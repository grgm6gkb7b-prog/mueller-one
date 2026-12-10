import Decimal from "decimal.js";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { hasPermission, requirePermission } from "@/server/authz/guard";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { actorOf, isUuid, parse, type Clock, type InventoryContext } from "@/modules/inventory/context";
import { lockExclusive, postStockTx, TX_OPTIONS } from "@/modules/inventory/ledger";
import { nextDocumentNumber } from "@/modules/inventory/numbers";
import { checkQuantity, inventoryDifference } from "@/modules/inventory/quantity";
import { findProductByCode } from "@/modules/inventory/service";
import { loadInventorySettings } from "@/modules/inventory/settings";
import { countSchema, recountSchema, sessionCreateSchema, sessionPostSchema } from "@/modules/inventory/schema";

/**
 * Inventur (Inventory Audit)
 *
 * Stichtagsregel: Beim Anlegen wird der Buchbestand (alle Bestandsarten) je Artikel und Lagerplatz zum
 * Stichtagszeitpunkt festgehalten. Bis zum Buchen oder Abbrechen sind die betroffenen Lagerplätze
 * (bei Warengruppen-Inventur nur deren Artikel) für bestandsverändernde Buchungen gesperrt. Die Differenz
 * ist daher immer „Zählmenge − Buchbestand zum Stichtag“ und wird als Inventurkorrektur auf den freien
 * Bestand gebucht.
 *
 * Blindzählung: Zählende (ohne Recht „Inventur auswerten“) sehen weder Buchbestand noch Differenz.
 * Nachzählung: Die Auswertung kann Positionen zur Nachzählung zurückgeben (neue Zählrunde).
 * Vier-Augen-Prinzip (Vorgabe zu E6): Übersteigt der Differenzwert die Schwelle aus den
 * Bestandsregeln, darf nicht dieselbe Person buchen, die die Inventur angelegt hat.
 */

export type SessionSummary = {
  id: string;
  number: string;
  title: string;
  kind: "FULL" | "PARTIAL";
  status: "COUNTING" | "POSTED" | "CANCELLED";
  warehouseLabel: string;
  categoryLabel: string | null;
  blind: boolean;
  cutoffAt: string;
  createdByName: string;
  itemCount: number;
  countedCount: number;
  differenceValue: string | null;
  postedAt: string | null;
  postedByName: string | null;
};

export type SessionItem = {
  id: string;
  productId: string;
  articleNumber: string;
  name: string;
  unit: string;
  decimals: number;
  gtin: string | null;
  locationId: string;
  locationCode: string;
  countRound: number;
  countedQuantity: string | null;
  addedDuringCount: boolean;
  /** nur mit Recht „Inventur auswerten“ oder bei offener Zählung */
  bookQuantity: string | null;
  difference: string | null;
  differenceValue: string | null;
  unitCost: string | null;
  lastCountedBy: string | null;
};

export type SessionDetail = SessionSummary & {
  note: string | null;
  canSeeBook: boolean;
  locations: { id: string; code: string }[];
  items: SessionItem[];
  totals: { items: number; counted: number; uncounted: number; withDifference: number | null; differenceValue: string | null; threshold: string; needsSecondPerson: boolean | null };
  cancelledAt: string | null;
  cancelledByName: string | null;
  createdById: string;
};

const sessionInclude = {
  warehouse: { include: { store: true } },
  locations: { include: { location: true } },
  _count: { select: { items: true } },
} satisfies Prisma.InventorySessionInclude;

async function categoryLabel(categoryId: string | null) {
  if (!categoryId) return null;
  const c = await db.productCategory.findUnique({ where: { id: categoryId } });
  return c ? `${c.code} ${c.name}` : null;
}

function summary(s: Prisma.InventorySessionGetPayload<{ include: typeof sessionInclude }>, countedCount: number, catLabel: string | null): SessionSummary {
  return {
    id: s.id,
    number: s.number,
    title: s.title,
    kind: s.kind,
    status: s.status,
    warehouseLabel: `${s.warehouse.store.code} · ${s.warehouse.name}`,
    categoryLabel: catLabel,
    blind: s.blind,
    cutoffAt: s.cutoffAt.toISOString(),
    createdByName: s.createdByName,
    itemCount: s._count.items,
    countedCount,
    differenceValue: s.differenceValue?.toFixed(2) ?? null,
    postedAt: s.postedAt?.toISOString() ?? null,
    postedByName: s.postedByName,
  };
}

const canCount = (ctx: InventoryContext) => hasPermission(ctx, "stocktaking.count") || hasPermission(ctx, "stocktaking.manage");
function requireCountOrManage(ctx: InventoryContext) {
  if (!canCount(ctx)) requirePermission(ctx, "stocktaking.count");
}

export async function listSessions(ctx: InventoryContext, query: { status?: string } = {}): Promise<SessionSummary[]> {
  requireCountOrManage(ctx);
  const status = query.status === "ALL" ? undefined : query.status === "DONE" ? { in: ["POSTED", "CANCELLED"] as ("POSTED" | "CANCELLED")[] } : ("COUNTING" as const);
  const rows = await db.inventorySession.findMany({ where: { organizationId: ctx.organizationId, ...(status ? { status } : {}) }, include: sessionInclude, orderBy: { createdAt: "desc" }, take: 200 });
  const counted = await db.inventoryItem.groupBy({ by: ["sessionId"], where: { sessionId: { in: rows.map((r) => r.id) }, countedQuantity: { not: null } }, _count: { _all: true } });
  const map = new Map(counted.map((c) => [c.sessionId, c._count._all]));
  return Promise.all(rows.map(async (r) => summary(r, map.get(r.id) ?? 0, await categoryLabel(r.categoryId))));
}

/** Einstandspreise je Artikel (Hauptlieferant zuerst, gleiche Formel wie die Preiskalkulation) */
async function landedCosts(tx: Prisma.TransactionClient, organizationId: string, productIds: string[]): Promise<Map<string, string>> {
  if (!productIds.length) return new Map();
  const rows = await tx.$queryRaw<{ product_id: string; landed: Prisma.Decimal }[]>`
    SELECT DISTINCT ON (sp.product_id) sp.product_id::text AS product_id,
      round(
        sp.list_purchase_price * (1 - coalesce(sp.discount_percent, 0) / 100)
        + coalesce(sp.freight_cost_amount, 0)
        + sp.list_purchase_price * (1 - coalesce(sp.discount_percent, 0) / 100) * coalesce(sp.freight_cost_percent, 0) / 100
      , 4) AS landed
    FROM supplier_products sp
    JOIN products pr ON pr.id = sp.product_id
    WHERE pr.organization_id = ${organizationId}::uuid AND sp.is_active AND sp.list_purchase_price IS NOT NULL
      AND sp.product_id IN (${Prisma.join(productIds.map((id) => Prisma.sql`${id}::uuid`))})
    ORDER BY sp.product_id, sp.is_preferred DESC, sp.created_at ASC`;
  return new Map(rows.map((r) => [r.product_id, r.landed.toFixed(4)]));
}

function inCategory(path: string | null | undefined, catPath: string | null) {
  return !catPath || path === catPath || !!path?.startsWith(catPath + "/");
}

export async function createSession(ctx: InventoryContext, input: unknown, clock: Clock = {}): Promise<SessionDetail> {
  requirePermission(ctx, "stocktaking.manage");
  const now = clock.now ?? new Date();
  const v = parse(sessionCreateSchema, input);
  const warehouse = await db.warehouse.findFirst({ where: { id: v.warehouseId, store: { organizationId: ctx.organizationId } }, include: { locations: { where: { isActive: true } } } });
  if (!warehouse) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { warehouseId: ["Lager existiert nicht."] });
  let locationIds = v.kind === "FULL" || !v.locationIds.length ? warehouse.locations.map((l) => l.id) : [...new Set(v.locationIds)];
  if (v.kind === "PARTIAL" && v.locationIds.length) {
    const valid = new Set(warehouse.locations.map((l) => l.id));
    if (locationIds.some((id) => !valid.has(id))) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { locationIds: ["Lagerplätze müssen zum gewählten Lager gehören."] });
  }
  // Auch deaktivierte Lagerplätze mit Restbestand gehören zur Stichtagsinventur
  if (v.kind === "FULL") {
    const inactiveWithStock = await db.stockBalance.findMany({ where: { location: { warehouseId: warehouse.id, isActive: false }, quantity: { not: 0 } }, distinct: ["locationId"], select: { locationId: true } });
    locationIds = [...new Set([...locationIds, ...inactiveWithStock.map((b) => b.locationId)])];
  }
  if (!locationIds.length) throw new ValidationError("Das Lager hat keine Lagerplätze.", { warehouseId: ["Keine Lagerplätze vorhanden."] });
  const category = v.categoryId ? await db.productCategory.findFirst({ where: { id: v.categoryId, organizationId: ctx.organizationId } }) : null;
  if (v.categoryId && !category) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { categoryId: ["Warengruppe existiert nicht."] });

  const id = await db.$transaction(async (tx) => {
    // Exklusiv: keine Buchung läuft gerade, der Stichtagsbestand ist konsistent
    await lockExclusive(tx, ctx.organizationId);
    const overlapping = await tx.inventorySession.findFirst({ where: { organizationId: ctx.organizationId, status: "COUNTING", locations: { some: { locationId: { in: locationIds } } } }, select: { number: true, title: true } });
    if (overlapping) throw new ConflictError(`Für diese Lagerplätze läuft bereits die Inventur ${overlapping.number} („${overlapping.title}“).`, { reason: "OVERLAPPING_SESSION" });
    const balances = await tx.stockBalance.groupBy({ by: ["productId", "locationId"], where: { organizationId: ctx.organizationId, locationId: { in: locationIds } }, _sum: { quantity: true } });
    const nonZero = balances.filter((b) => b._sum.quantity && !b._sum.quantity.isZero());
    const products = new Map((await tx.product.findMany({ where: { id: { in: [...new Set(nonZero.map((b) => b.productId))] } }, select: { id: true, category: { select: { path: true } } } })).map((p) => [p.id, p.category?.path ?? null]));
    const selected = nonZero.filter((b) => inCategory(products.get(b.productId), category?.path ?? null));
    const costs = await landedCosts(tx, ctx.organizationId, [...new Set(selected.map((b) => b.productId))]);
    const number = await nextDocumentNumber(tx, ctx.organizationId, "INV", now, 4);
    const s = await tx.inventorySession.create({
      data: { organizationId: ctx.organizationId, number, title: v.title, kind: v.kind, warehouseId: warehouse.id, categoryId: category?.id ?? null, blind: v.blind, cutoffAt: now, note: v.note, createdById: ctx.userId, createdByName: ctx.userName, createdAt: now },
    });
    await tx.inventorySessionLocation.createMany({ data: locationIds.map((locationId) => ({ sessionId: s.id, locationId })) });
    if (selected.length) {
      await tx.inventoryItem.createMany({
        data: selected.map((b) => ({ sessionId: s.id, productId: b.productId, locationId: b.locationId, bookQuantity: b._sum.quantity!.toFixed(3), unitCost: costs.get(b.productId) ?? null })),
      });
    }
    await tx.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "InventorySession", entityId: s.id, action: "CREATE", changes: { number, kind: v.kind, locations: locationIds.length, items: selected.length, cutoffAt: now.toISOString() }, userId: ctx.userId, userName: ctx.userName } });
    return s.id;
  }, TX_OPTIONS);
  return getSession(ctx, id);
}

async function loadSession(ctx: InventoryContext, id: string) {
  if (!isUuid(id)) throw new NotFoundError("Inventur nicht gefunden.");
  const s = await db.inventorySession.findFirst({ where: { id, organizationId: ctx.organizationId }, include: sessionInclude });
  if (!s) throw new NotFoundError("Inventur nicht gefunden.");
  return s;
}

export async function getSession(ctx: InventoryContext, id: string): Promise<SessionDetail> {
  requireCountOrManage(ctx);
  const s = await loadSession(ctx, id);
  const manager = hasPermission(ctx, "stocktaking.manage");
  const canSeeBook = manager || !s.blind;
  const items = await db.inventoryItem.findMany({
    where: { sessionId: id },
    include: { product: { include: { baseUnit: true, barcodes: { where: { isPrimary: true } } } }, location: true, counts: { orderBy: { countedAt: "desc" }, take: 1 } },
    orderBy: [{ location: { code: "asc" } }, { product: { articleNumber: "asc" } }],
  });
  const settings = await loadInventorySettings(ctx.organizationId);
  let value = new Decimal(0);
  let withDiff = 0;
  const views: SessionItem[] = items.map((i) => {
    const counted = i.countedQuantity?.toFixed(3) ?? null;
    const diff = counted !== null ? inventoryDifference(counted, i.bookQuantity.toString()) : null;
    const diffValue = diff && i.unitCost ? diff.times(i.unitCost.toString()).toDecimalPlaces(2) : null;
    if (diff && !diff.isZero()) withDiff++;
    if (diffValue) value = value.plus(diffValue.abs());
    return {
      id: i.id,
      productId: i.productId,
      articleNumber: i.product.articleNumber,
      name: i.product.name,
      unit: i.product.baseUnit.code,
      decimals: i.product.baseUnit.decimals,
      gtin: i.product.barcodes[0]?.code ?? null,
      locationId: i.locationId,
      locationCode: i.location.code,
      countRound: i.countRound,
      countedQuantity: counted,
      addedDuringCount: i.addedDuringCount,
      bookQuantity: canSeeBook ? i.bookQuantity.toFixed(3) : null,
      difference: canSeeBook && diff ? diff.toFixed(3) : null,
      differenceValue: canSeeBook && diffValue ? diffValue.toFixed(2) : null,
      unitCost: manager ? i.unitCost?.toFixed(4) ?? null : null,
      lastCountedBy: i.counts[0]?.countedByName ?? null,
    };
  });
  const counted = views.filter((v) => v.countedQuantity !== null).length;
  return {
    ...summary(s, counted, await categoryLabel(s.categoryId)),
    note: s.note,
    canSeeBook,
    locations: s.locations.map((l) => ({ id: l.locationId, code: l.location.code })).sort((a, b) => a.code.localeCompare(b.code)),
    items: views,
    totals: {
      items: views.length,
      counted,
      uncounted: views.length - counted,
      withDifference: canSeeBook ? withDiff : null,
      differenceValue: manager ? (s.differenceValue?.toFixed(2) ?? value.toFixed(2)) : null,
      threshold: settings.auditApprovalThreshold,
      needsSecondPerson: manager ? value.gte(settings.auditApprovalThreshold) : null,
    },
    cancelledAt: s.cancelledAt?.toISOString() ?? null,
    cancelledByName: s.cancelledByName,
    createdById: s.createdById,
  };
}

export type CountResult = { itemId: string; articleNumber: string; name: string; unit: string; locationCode: string; countedQuantity: string; round: number; added: boolean; message: string };

/** Zählung erfassen: Menge setzen (SET) oder zu einer Teilzählung addieren (ADD). */
export async function recordCount(ctx: InventoryContext, sessionId: string, input: unknown, clock: Clock = {}): Promise<CountResult> {
  requireCountOrManage(ctx);
  const now = clock.now ?? new Date();
  const v = parse(countSchema, input);
  const s = await loadSession(ctx, sessionId);
  if (s.status !== "COUNTING") throw new ConflictError("Die Inventur ist abgeschlossen; Zählungen sind nicht mehr möglich.");
  if (!s.locations.some((l) => l.locationId === v.locationId)) throw new ValidationError("Der Lagerplatz gehört nicht zu dieser Inventur.", { locationId: ["Lagerplatz gehört nicht zur Inventur."] });
  const product = v.productId
    ? await db.product.findFirst({ where: { id: v.productId, organizationId: ctx.organizationId }, include: { baseUnit: true, category: true } })
    : await (async () => {
        const found = await findProductByCode(ctx.organizationId, v.code!);
        return found ? db.product.findFirst({ where: { id: found.id }, include: { baseUnit: true, category: true } }) : null;
      })();
  if (!product) {
    const msg = v.code ? `Unbekannter Code „${v.code}“.` : "Artikel nicht gefunden.";
    throw new ValidationError(msg, { code: [msg] });
  }
  const check = checkQuantity(v.quantity, { unitDecimals: product.baseUnit.decimals, unitLabel: product.baseUnit.code, allowZero: true });
  if (!check.ok) throw new ValidationError(check.message, { quantity: [check.message] });
  if (s.categoryId) {
    const cat = await db.productCategory.findUnique({ where: { id: s.categoryId } });
    if (!inCategory(product.category?.path, cat?.path ?? null)) throw new ValidationError(`Artikel ${product.articleNumber} gehört nicht zur Warengruppe dieser Inventur.`, { code: ["Artikel gehört nicht zur Warengruppe."] });
  }
  const location = s.locations.find((l) => l.locationId === v.locationId)!.location;

  const result = await db.$transaction(async (tx) => {
    let added = false;
    let item = await tx.inventoryItem.findUnique({ where: { sessionId_productId_locationId: { sessionId, productId: product.id, locationId: v.locationId } } });
    if (!item) {
      // Während der Zählung gefunden: Buchbestand zum Stichtag war 0 (sonst stünde der Artikel in der Liste)
      const cost = (await landedCosts(tx, ctx.organizationId, [product.id])).get(product.id) ?? null;
      await tx.inventoryItem.createMany({ data: [{ sessionId, productId: product.id, locationId: v.locationId, bookQuantity: "0", unitCost: cost, addedDuringCount: true }], skipDuplicates: true });
      item = await tx.inventoryItem.findUniqueOrThrow({ where: { sessionId_productId_locationId: { sessionId, productId: product.id, locationId: v.locationId } } });
      added = true;
    }
    // Zeile sperren, damit gleichzeitige Teilzählungen (ADD) nicht verloren gehen
    const [row] = await tx.$queryRaw<{ counted_quantity: Prisma.Decimal | null; count_round: number }[]>`SELECT counted_quantity, count_round FROM inventory_items WHERE id = ${item.id}::uuid FOR UPDATE`;
    const next = v.mode === "ADD" ? new Decimal(row.counted_quantity?.toString() ?? "0").plus(check.value) : new Decimal(check.value);
    await tx.inventoryItem.update({ where: { id: item.id }, data: { countedQuantity: next.toFixed(3) } });
    await tx.inventoryCount.create({ data: { itemId: item.id, round: row.count_round, mode: v.mode, quantity: check.value.toFixed(3), resultQuantity: next.toFixed(3), countedById: ctx.userId, countedByName: ctx.userName, countedAt: now } });
    return { itemId: item.id, counted: next, round: row.count_round, added };
  });
  const q = result.counted.toNumber().toLocaleString("de-DE", { maximumFractionDigits: 3 });
  return {
    itemId: result.itemId,
    articleNumber: product.articleNumber,
    name: product.name,
    unit: product.baseUnit.code,
    locationCode: location.code,
    countedQuantity: result.counted.toFixed(3),
    round: result.round,
    added: result.added,
    message: `${product.articleNumber} ${product.name} an ${location.code}: ${q} ${product.baseUnit.code} gezählt${result.added ? " (neu gefunden)" : ""}`,
  };
}

/** Positionen zur Nachzählung zurückgeben: neue Zählrunde, bisherige Zählung bleibt im Protokoll. */
export async function requestRecount(ctx: InventoryContext, sessionId: string, input: unknown): Promise<{ updated: number }> {
  requirePermission(ctx, "stocktaking.manage");
  const v = parse(recountSchema, input);
  const s = await loadSession(ctx, sessionId);
  if (s.status !== "COUNTING") throw new ConflictError("Die Inventur ist abgeschlossen.");
  const r = await db.inventoryItem.updateMany({ where: { sessionId, id: { in: v.itemIds } }, data: { countedQuantity: null, countRound: { increment: 1 } } });
  await db.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "InventorySession", entityId: sessionId, action: "RECOUNT", changes: { itemIds: v.itemIds }, userId: ctx.userId, userName: ctx.userName } });
  return { updated: r.count };
}

/** Differenzen buchen und Inventur abschließen (gibt die Lagerplätze frei). */
export async function postSession(ctx: InventoryContext, sessionId: string, input: unknown, clock: Clock = {}): Promise<SessionDetail & { replayed: boolean }> {
  requirePermission(ctx, "stocktaking.manage");
  const now = clock.now ?? new Date();
  const v = parse(sessionPostSchema, input);
  const s = await loadSession(ctx, sessionId);
  if (s.status === "POSTED") return { ...(await getSession(ctx, sessionId)), replayed: true };
  if (s.status === "CANCELLED") throw new ConflictError("Die Inventur wurde abgebrochen.");
  const items = await db.inventoryItem.findMany({ where: { sessionId }, include: { product: { select: { articleNumber: true } } } });
  const uncounted = items.filter((i) => i.countedQuantity === null);
  if (uncounted.length && !v.zeroUncounted) {
    throw new ValidationError(`${uncounted.length} Position(en) sind noch nicht gezählt. Bitte zählen oder ausdrücklich mit Menge 0 übernehmen.`, {
      zeroUncounted: [`Nicht gezählt: ${uncounted.slice(0, 10).map((i) => i.product.articleNumber).join(", ")}${uncounted.length > 10 ? " …" : ""}`],
    });
  }
  const settings = await loadInventorySettings(ctx.organizationId);
  let value = new Decimal(0);
  const lines = items
    .map((i) => {
      const diff = inventoryDifference(i.countedQuantity?.toString() ?? "0", i.bookQuantity.toString());
      if (i.unitCost) value = value.plus(diff.times(i.unitCost.toString()).abs());
      return { productId: i.productId, locationId: i.locationId, bucket: "UNRESTRICTED" as const, quantity: diff };
    })
    .filter((l) => !l.quantity.isZero());
  value = value.toDecimalPlaces(2);
  if (value.gte(settings.auditApprovalThreshold) && s.createdById === ctx.userId) {
    throw new ForbiddenError(
      `Der Differenzwert von ${value.toNumber().toLocaleString("de-DE", { style: "currency", currency: "EUR" })} erreicht die Freigabeschwelle von ${Number(settings.auditApprovalThreshold).toLocaleString("de-DE", { style: "currency", currency: "EUR" })}. Bitte von einer zweiten Person buchen lassen (Vier-Augen-Prinzip).`,
    );
  }
  const done = await db.$transaction(async (tx) => {
    const locked = await tx.inventorySession.updateMany({ where: { id: sessionId, status: "COUNTING" }, data: { note: s.note } });
    if (locked.count === 0) return false;
    if (uncounted.length) {
      await tx.inventoryItem.updateMany({ where: { sessionId, countedQuantity: null }, data: { countedQuantity: "0" } });
      await tx.inventoryCount.createMany({
        data: uncounted.map((i) => ({ itemId: i.id, round: i.countRound, mode: "SET", quantity: "0", resultQuantity: "0", countedById: ctx.userId, countedByName: `${ctx.userName} (nicht gezählt, als 0 übernommen)`, countedAt: now })),
      });
    }
    let postingId: string | null = null;
    if (lines.length) {
      const posting = await postStockTx(tx, {
        organizationId: ctx.organizationId,
        type: "INVENTORY_ADJUSTMENT",
        idempotencyKey: `INV:${sessionId}`,
        sourceType: "InventorySession",
        sourceId: sessionId,
        reason: `Inventur ${s.number} („${s.title}“), Stichtag ${s.cutoffAt.toISOString()}`,
        lines,
        actor: actorOf(ctx),
        now,
        negativeCheck: "SKIP",
        ownInventorySessionId: sessionId,
      });
      postingId = posting.postingId;
    }
    await tx.inventorySession.update({ where: { id: sessionId }, data: { status: "POSTED", postedAt: now, postedById: ctx.userId, postedByName: ctx.userName, postingId, differenceValue: value.toFixed(2) } });
    await tx.auditLog.create({
      data: { organizationId: ctx.organizationId, entityType: "InventorySession", entityId: sessionId, action: "POST", changes: { postingId, lines: lines.length, differenceValue: value.toFixed(2), zeroUncounted: uncounted.length }, userId: ctx.userId, userName: ctx.userName },
    });
    return true;
  }, TX_OPTIONS);
  return { ...(await getSession(ctx, sessionId)), replayed: !done };
}

export async function cancelSession(ctx: InventoryContext, sessionId: string, clock: Clock = {}): Promise<SessionDetail> {
  requirePermission(ctx, "stocktaking.manage");
  const s = await loadSession(ctx, sessionId);
  if (s.status === "CANCELLED") return getSession(ctx, sessionId);
  if (s.status !== "COUNTING") throw new ConflictError("Eine gebuchte Inventur kann nicht abgebrochen werden.");
  await db.inventorySession.updateMany({ where: { id: sessionId, status: "COUNTING" }, data: { status: "CANCELLED", cancelledAt: clock.now ?? new Date(), cancelledByName: ctx.userName } });
  await db.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "InventorySession", entityId: sessionId, action: "CANCEL", changes: {}, userId: ctx.userId, userName: ctx.userName } });
  return getSession(ctx, sessionId);
}
