import Decimal from "decimal.js";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { ConflictError, NotFoundError, ValidationError } from "@/server/errors";
import { actorOf, isUuid, parse, type Clock, type InventoryContext } from "@/modules/inventory/context";
import { postStockTx, TX_OPTIONS, type Actor, type StockIssue } from "@/modules/inventory/ledger";
import { nextDocumentNumber } from "@/modules/inventory/numbers";
import { checkQuantity } from "@/modules/inventory/quantity";
import { loadPriceLists, resolvePrices } from "@/modules/pricing/data";
import { effectiveUnitPrice } from "@/modules/sales/calc";
import { lineValue, returnable, returnedByRef, returnTotal } from "./calc";
import { CONDITION_BUCKET, CUSTOMER_RETURN_STATUS_LABELS, type CustomerReturnStatus, type ReturnCondition, type ReturnReason } from "./labels";
import { customerReturnCreateSchema, customerReturnItemCreateSchema, customerReturnItemUpdateSchema, customerReturnUpdateSchema, returnCancelSchema, returnListQuerySchema } from "./schema";

/**
 * Kundenretouren (Rücknahme an der Infotheke).
 *
 * Ablauf: Retoure erfassen (mit oder ohne Kundenauftrag) → Positionen mit Grund und Zustand →
 * buchen. Die Buchung „Kundenretoure“ bucht die Ware je Zustand ein: einwandfrei → frei verfügbar,
 * zu prüfen → gesperrt, beschädigt → beschädigter Bestand. Die Erstattung (brutto) steht auf dem
 * Retourenbeleg; ausgezahlt bzw. gutgeschrieben wird an der Kasse (Kassenanbindung offen, E1).
 *
 * Mit Auftragsbezug kann höchstens die ausgegebene Menge abzüglich bereits zurückgenommener Mengen
 * zurückgegeben werden. Eine gebuchte Retoure ist unveränderlich (Datenbank-Trigger, Migration returns).
 */

type Tx = Prisma.TransactionClient;
type Client = Tx | typeof db;
const ORDER_RETURNABLE = ["PARTIALLY_DELIVERED", "COMPLETED", "CLOSED"];
const fmtQty = (v: Decimal.Value) => Number(new Decimal(v).toFixed(3)).toLocaleString("de-DE", { maximumFractionDigits: 3 });

const returnInclude = {
  store: true,
  customer: true,
  customerOrder: { include: { items: { orderBy: { lineNo: "asc" }, include: { product: { include: { baseUnit: true } } } } } },
  items: {
    orderBy: { lineNo: "asc" },
    include: { product: { include: { baseUnit: true } }, location: true, customerOrderItem: true },
  },
} satisfies Prisma.CustomerReturnInclude;
type ReturnRow = Prisma.CustomerReturnGetPayload<{ include: typeof returnInclude }>;

export type CustomerReturnItemView = {
  id: string;
  lineNo: number;
  productId: string;
  articleNumber: string;
  name: string;
  unit: string;
  decimals: number;
  customerOrderItemId: string | null;
  orderLineNo: number | null;
  quantity: string;
  unitPrice: string;
  value: string;
  reason: ReturnReason;
  condition: ReturnCondition;
  locationId: string;
  locationCode: string;
  note: string | null;
};

export type CustomerReturnView = {
  id: string;
  number: string;
  status: CustomerReturnStatus;
  store: { id: string; code: string; name: string; addressLines: string[] };
  customer: { id: string; customerNumber: string; name: string; addressLines: string[] } | null;
  customerName: string | null;
  customerLabel: string;
  order: { id: string; number: string; status: string } | null;
  /** Zurücknehmbare Auftragspositionen (nur im Entwurf mit Auftragsbezug) */
  orderLines: { itemId: string; lineNo: number; productId: string; articleNumber: string; name: string; unit: string; delivered: string; returned: string; returnable: string; unitPrice: string }[];
  note: string | null;
  version: number;
  items: CustomerReturnItemView[];
  total: string;
  postingId: string | null;
  createdByName: string;
  createdAt: string;
  postedAt: string | null;
  postedByName: string | null;
  cancelledAt: string | null;
  cancelledByName: string | null;
  cancelReason: string | null;
  /** Aktive Lagerplätze des Marktes (Auswahl für die Einbuchung) */
  locations: { id: string; code: string }[];
  history: { id: string; action: string; changes: Record<string, unknown>; userName: string | null; createdAt: string }[];
};

const address = (a: { street: string | null; postalCode: string | null; city: string | null }) =>
  [a.street, [a.postalCode, a.city].filter(Boolean).join(" ")].filter((x): x is string => Boolean(x && x.trim()));

async function loadRow(organizationId: string, id: string, client: Client = db): Promise<ReturnRow> {
  if (!isUuid(id)) throw new NotFoundError("Kundenretoure nicht gefunden.");
  const r = await client.customerReturn.findFirst({ where: { id, organizationId }, include: returnInclude });
  if (!r) throw new NotFoundError("Kundenretoure nicht gefunden.");
  return r;
}

async function storeLocations(client: Client, storeId: string) {
  return client.warehouseLocation.findMany({ where: { isActive: true, warehouse: { storeId, isActive: true } }, orderBy: { code: "asc" }, select: { id: true, code: true } });
}

/** Bereits zurückgenommene Mengen je Auftragsposition (gebuchte Retouren und offene Entwürfe) */
async function returnedForOrder(client: Client, orderId: string, opts: { countStatuses: readonly CustomerReturnStatus[]; excludeItemId?: string }) {
  const rows = await client.customerReturnItem.findMany({
    where: { customerOrderItem: { orderId }, return: { status: { in: [...opts.countStatuses] } } },
    select: { id: true, customerOrderItemId: true, quantity: true, return: { select: { status: true } } },
  });
  return returnedByRef(
    rows.map((r) => ({ id: r.id, refId: r.customerOrderItemId, quantity: r.quantity.toString(), status: r.return.status })),
    { countStatuses: opts.countStatuses, excludeItemId: opts.excludeItemId },
  );
}

async function toView(r: ReturnRow): Promise<CustomerReturnView> {
  const items: CustomerReturnItemView[] = r.items.map((i) => ({
    id: i.id,
    lineNo: i.lineNo,
    productId: i.productId,
    articleNumber: i.product.articleNumber,
    name: i.product.name,
    unit: i.product.baseUnit.code,
    decimals: i.product.baseUnit.decimals,
    customerOrderItemId: i.customerOrderItemId,
    orderLineNo: r.customerOrder?.items.find((o) => o.id === i.customerOrderItemId)?.lineNo ?? null,
    quantity: i.quantity.toFixed(3),
    unitPrice: i.unitPrice.toFixed(4),
    value: lineValue(i.quantity.toString(), i.unitPrice.toString()),
    reason: i.reason,
    condition: i.condition,
    locationId: i.locationId,
    locationCode: i.location.code,
    note: i.note,
  }));
  let orderLines: CustomerReturnView["orderLines"] = [];
  if (r.customerOrder && r.status === "DRAFT") {
    const returned = await returnedForOrder(db, r.customerOrder.id, { countStatuses: ["POSTED", "DRAFT"] });
    orderLines = r.customerOrder.items
      .filter((i) => i.deliveredQuantity.gt(0))
      .map((i) => {
        const done = (returned.get(i.id) ?? new Decimal(0)).toFixed(3);
        return {
          itemId: i.id,
          lineNo: i.lineNo,
          productId: i.productId,
          articleNumber: i.product.articleNumber,
          name: i.product.name,
          unit: i.product.baseUnit.code,
          delivered: i.deliveredQuantity.toFixed(3),
          returned: done,
          returnable: returnable(i.deliveredQuantity.toString(), done),
          unitPrice: effectiveUnitPrice(i.unitPrice.toString(), i.discountPercent.toString()),
        };
      });
  }
  const [locations, history] = await Promise.all([
    r.status === "DRAFT" ? storeLocations(db, r.storeId) : Promise.resolve([]),
    db.auditLog.findMany({ where: { organizationId: r.organizationId, entityType: "CustomerReturn", entityId: r.id }, orderBy: { createdAt: "desc" }, take: 100 }),
  ]);
  return {
    id: r.id,
    number: r.number,
    status: r.status,
    store: { id: r.store.id, code: r.store.code, name: r.store.name, addressLines: address(r.store) },
    customer: r.customer ? { id: r.customer.id, customerNumber: r.customer.customerNumber, name: r.customer.name, addressLines: address(r.customer) } : null,
    customerName: r.customerName,
    customerLabel: r.customer ? `${r.customer.customerNumber} ${r.customer.name}` : r.customerName ?? "Laufkundschaft",
    order: r.customerOrder ? { id: r.customerOrder.id, number: r.customerOrder.number, status: r.customerOrder.status } : null,
    orderLines,
    note: r.note,
    version: r.version,
    items,
    total: returnTotal(items),
    postingId: r.postingId,
    createdByName: r.createdByName,
    createdAt: r.createdAt.toISOString(),
    postedAt: r.postedAt?.toISOString() ?? null,
    postedByName: r.postedByName,
    cancelledAt: r.cancelledAt?.toISOString() ?? null,
    cancelledByName: r.cancelledByName,
    cancelReason: r.cancelReason,
    locations,
    history: history.map((h) => ({ id: h.id, action: h.action, changes: h.changes as Record<string, unknown>, userName: h.userName, createdAt: h.createdAt.toISOString() })),
  };
}

export async function getCustomerReturn(ctx: InventoryContext, id: string): Promise<CustomerReturnView> {
  requirePermission(ctx, "return.read");
  return toView(await loadRow(ctx.organizationId, id));
}

const audit = (tx: Client, organizationId: string, actor: Actor, id: string, action: string, changes: Record<string, unknown> = {}) =>
  tx.auditLog.create({ data: { organizationId, entityType: "CustomerReturn", entityId: id, action, changes: changes as Prisma.InputJsonValue, userId: actor.userId, userName: actor.userName } });

// ─────────────────────────────────────────────────────────────
// Übersicht
// ─────────────────────────────────────────────────────────────

export type CustomerReturnSummary = {
  id: string;
  number: string;
  status: CustomerReturnStatus;
  customerLabel: string;
  orderNumber: string | null;
  lines: number;
  total: string;
  createdAt: string;
  postedAt: string | null;
  createdByName: string;
};

export async function listCustomerReturns(ctx: InventoryContext, rawQuery: unknown = {}): Promise<{ items: CustomerReturnSummary[]; counts: Record<string, number> }> {
  requirePermission(ctx, "return.read");
  const q = parse(returnListQuerySchema, rawQuery);
  const status = (["DRAFT", "POSTED", "CANCELLED"] as const).find((s) => s === q.status);
  const where: Prisma.CustomerReturnWhereInput = {
    organizationId: ctx.organizationId,
    ...(status ? { status } : {}),
    ...(q.q
      ? {
          OR: [
            { number: { contains: q.q, mode: "insensitive" } },
            { customerName: { contains: q.q, mode: "insensitive" } },
            { customer: { name: { contains: q.q, mode: "insensitive" } } },
            { customer: { customerNumber: { contains: q.q, mode: "insensitive" } } },
            { customerOrder: { number: { contains: q.q, mode: "insensitive" } } },
            { items: { some: { product: { OR: [{ articleNumber: { contains: q.q, mode: "insensitive" } }, { name: { contains: q.q, mode: "insensitive" } }] } } } },
          ],
        }
      : {}),
  };
  const [rows, grouped] = await Promise.all([
    db.customerReturn.findMany({ where, include: { customer: true, customerOrder: { select: { number: true } }, items: { select: { quantity: true, unitPrice: true } } }, orderBy: [{ createdAt: "desc" }, { number: "desc" }], take: 300 }),
    db.customerReturn.groupBy({ by: ["status"], where: { organizationId: ctx.organizationId }, _count: { _all: true } }),
  ]);
  return {
    items: rows.map((r) => ({
      id: r.id,
      number: r.number,
      status: r.status,
      customerLabel: r.customer ? `${r.customer.customerNumber} ${r.customer.name}` : r.customerName ?? "Laufkundschaft",
      orderNumber: r.customerOrder?.number ?? null,
      lines: r.items.length,
      total: returnTotal(r.items.map((i) => ({ quantity: i.quantity.toString(), unitPrice: i.unitPrice.toString() }))),
      createdAt: r.createdAt.toISOString(),
      postedAt: r.postedAt?.toISOString() ?? null,
      createdByName: r.createdByName,
    })),
    counts: Object.fromEntries(grouped.map((g) => [g.status, g._count._all])),
  };
}

/** Retouren zu einem Kundenauftrag (für die Auftragsansicht) */
export async function customerReturnsForOrder(ctx: InventoryContext, orderId: string): Promise<CustomerReturnSummary[]> {
  if (!ctx.permissions.has("return.read") || !isUuid(orderId)) return [];
  const rows = await db.customerReturn.findMany({ where: { organizationId: ctx.organizationId, customerOrderId: orderId }, include: { customer: true, items: { select: { quantity: true, unitPrice: true } } }, orderBy: [{ createdAt: "asc" }, { number: "asc" }] });
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    status: r.status,
    customerLabel: r.customer ? `${r.customer.customerNumber} ${r.customer.name}` : r.customerName ?? "Laufkundschaft",
    orderNumber: null,
    lines: r.items.length,
    total: returnTotal(r.items.map((i) => ({ quantity: i.quantity.toString(), unitPrice: i.unitPrice.toString() }))),
    createdAt: r.createdAt.toISOString(),
    postedAt: r.postedAt?.toISOString() ?? null,
    createdByName: r.createdByName,
  }));
}

// ─────────────────────────────────────────────────────────────
// Erfassung
// ─────────────────────────────────────────────────────────────

export async function createCustomerReturn(ctx: InventoryContext, input: unknown, clock: Clock = {}): Promise<CustomerReturnView> {
  requirePermission(ctx, "return.customer");
  const now = clock.now ?? new Date();
  const v = parse(customerReturnCreateSchema, input);
  let storeId = v.storeId;
  let customerId = v.customerId;
  if (v.customerOrderId) {
    const o = await db.customerOrder.findFirst({ where: { id: v.customerOrderId, organizationId: ctx.organizationId }, include: { items: true } });
    if (!o) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { customerOrderId: ["Auftrag nicht gefunden."] });
    if (!ORDER_RETURNABLE.includes(o.status) || !o.items.some((i) => i.deliveredQuantity.gt(0))) {
      throw new ValidationError(`Aus Auftrag ${o.number} wurde noch keine Ware ausgegeben. Eine Retoure ist erst nach der Ausgabe möglich.`, { customerOrderId: ["Noch keine Ware ausgegeben."] });
    }
    storeId = o.storeId;
    customerId = o.customerId;
  }
  if (customerId) {
    const c = await db.customer.findFirst({ where: { id: customerId, organizationId: ctx.organizationId } });
    if (!c) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { customerId: ["Kunde nicht gefunden."] });
  }
  const store = storeId
    ? await db.store.findFirst({ where: { id: storeId, organizationId: ctx.organizationId } })
    : await db.store.findFirst({ where: { organizationId: ctx.organizationId, isActive: true }, orderBy: { code: "asc" } });
  if (!store) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { storeId: ["Markt nicht gefunden."] });
  const id = await db.$transaction(async (tx) => {
    const number = await nextDocumentNumber(tx, ctx.organizationId, "KR", now);
    const r = await tx.customerReturn.create({
      data: {
        organizationId: ctx.organizationId,
        number,
        storeId: store.id,
        customerId,
        customerOrderId: v.customerOrderId,
        customerName: customerId ? null : v.customerName,
        note: v.note,
        createdById: ctx.userId,
        createdByName: ctx.userName,
        createdAt: now,
      },
    });
    await audit(tx, ctx.organizationId, actorOf(ctx), r.id, "CREATE", { number, customerId, customerOrderId: v.customerOrderId, storeId: store.id });
    return r.id;
  });
  return getCustomerReturn(ctx, id);
}

async function loadDraft(ctx: InventoryContext, id: string) {
  const r = await loadRow(ctx.organizationId, id);
  if (r.status !== "DRAFT") throw new ConflictError(`Die Kundenretoure ist ${r.status === "POSTED" ? "bereits gebucht" : "verworfen"} und kann nicht mehr geändert werden.`, { reason: "NOT_EDITABLE", status: r.status });
  return r;
}

/** Erhöht die Version eines Entwurfs (schützt vor gleichzeitigem Buchen). */
async function touchDraft(tx: Tx, id: string) {
  const u = await tx.customerReturn.updateMany({ where: { id, status: "DRAFT" }, data: { version: { increment: 1 } } });
  if (u.count === 0) throw new ConflictError("Die Kundenretoure wurde zwischenzeitlich gebucht oder verworfen. Bitte neu laden.");
}

export async function updateCustomerReturn(ctx: InventoryContext, id: string, input: unknown): Promise<CustomerReturnView> {
  requirePermission(ctx, "return.customer");
  const v = parse(customerReturnUpdateSchema, input);
  const r = await loadDraft(ctx, id);
  await db.$transaction(async (tx) => {
    const u = await tx.customerReturn.updateMany({ where: { id, version: v.version, status: "DRAFT" }, data: { customerName: r.customerId ? null : v.customerName, note: v.note, version: { increment: 1 } } });
    if (u.count === 0) throw new ConflictError("Die Kundenretoure wurde zwischenzeitlich geändert. Bitte neu laden.", { reason: "STALE_VERSION" });
    await audit(tx, ctx.organizationId, actorOf(ctx), id, "UPDATE", { customerName: v.customerName, note: v.note });
  });
  return getCustomerReturn(ctx, id);
}

async function currentGross(organizationId: string, storeId: string, productId: string, at: Date) {
  const { central, lists } = await loadPriceLists(organizationId);
  const local = lists.find((l) => l.scope === "STORE" && l.storeId === storeId);
  const resolved = await resolvePrices(organizationId, [productId], at, { centralId: central.id, storeListId: local?.id ?? null });
  return resolved.get(productId)?.effective?.grossPrice ?? null;
}

async function resolveLocation(r: ReturnRow, locationId: string | null, defaultCode: string | null, field = "locationId") {
  const locations = await storeLocations(db, r.storeId);
  if (locationId) {
    const l = locations.find((x) => x.id === locationId);
    if (!l) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { [field]: ["Lagerplatz gehört nicht zum Markt der Retoure oder ist deaktiviert."] });
    return l;
  }
  const l = (defaultCode && locations.find((x) => x.code === defaultCode)) || locations[0];
  if (!l) throw new ValidationError(`Im Markt ${r.store.name} ist kein aktiver Lagerplatz angelegt.`, { [field]: ["Kein Lagerplatz vorhanden."] });
  return l;
}

function assertReturnable(item: { articleNumber: string; unit: string; delivered: Prisma.Decimal; already: Decimal }, quantity: Decimal) {
  const max = new Decimal(returnable(item.delivered.toString(), item.already));
  if (quantity.gt(max)) {
    const msg = max.isZero()
      ? `Von ${item.articleNumber} ist bereits die gesamte ausgegebene Menge zurückgenommen oder in einer offenen Retoure erfasst.`
      : `Höchstens ${fmtQty(max)} ${item.unit} zurücknehmbar (ausgegeben ${fmtQty(item.delivered.toString())}, bereits zurück bzw. in offenen Retouren ${fmtQty(item.already)}).`;
    throw new ValidationError(`${item.articleNumber}: ${msg}`, { quantity: [msg] });
  }
}

export async function addCustomerReturnItem(ctx: InventoryContext, id: string, input: unknown, clock: Clock = {}): Promise<CustomerReturnView> {
  requirePermission(ctx, "return.customer");
  const now = clock.now ?? new Date();
  const v = parse(customerReturnItemCreateSchema, input);
  const r = await loadDraft(ctx, id);
  let productId = v.productId;
  let orderItem: NonNullable<ReturnRow["customerOrder"]>["items"][number] | null = null;
  if (v.customerOrderItemId) {
    orderItem = r.customerOrder?.items.find((i) => i.id === v.customerOrderItemId) ?? null;
    if (!orderItem) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { customerOrderItemId: ["Position gehört nicht zum Auftrag dieser Retoure."] });
    productId = orderItem.productId;
  } else if (r.customerOrder) {
    // Mit Auftragsbezug: Artikel einer Auftragsposition zuordnen
    orderItem = r.customerOrder.items.find((i) => i.productId === productId) ?? null;
    if (!orderItem) throw new ValidationError("Der Artikel steht nicht im Auftrag dieser Retoure. Bitte eine Retoure ohne Auftragsbezug erfassen.", { productId: ["Artikel nicht im Auftrag."] });
  }
  const p = await db.product.findFirst({ where: { id: productId!, organizationId: ctx.organizationId }, include: { baseUnit: true } });
  if (!p) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { productId: ["Artikel nicht gefunden."] });
  const qc = checkQuantity(v.quantity, { unitDecimals: p.baseUnit.decimals, unitLabel: p.baseUnit.name });
  if (!qc.ok) throw new ValidationError(qc.message, { quantity: [qc.message] });
  if (orderItem) {
    const already = (await returnedForOrder(db, r.customerOrder!.id, { countStatuses: ["POSTED", "DRAFT"] })).get(orderItem.id) ?? new Decimal(0);
    assertReturnable({ articleNumber: p.articleNumber, unit: p.baseUnit.code, delivered: orderItem.deliveredQuantity, already }, qc.value);
  }
  const price = v.unitPrice ?? (orderItem ? effectiveUnitPrice(orderItem.unitPrice.toString(), orderItem.discountPercent.toString()) : await currentGross(ctx.organizationId, r.storeId, p.id, now));
  if (price === null) throw new ValidationError("Für diesen Artikel ist kein Verkaufspreis gepflegt. Bitte den Erstattungsbetrag je Einheit angeben.", { unitPrice: ["Bitte einen Betrag je Einheit angeben."] });
  const location = await resolveLocation(r, v.locationId, p.defaultLocation);
  await db.$transaction(async (tx) => {
    await touchDraft(tx, id);
    const max = await tx.customerReturnItem.aggregate({ where: { returnId: id }, _max: { lineNo: true } });
    const item = await tx.customerReturnItem.create({
      data: { returnId: id, lineNo: (max._max.lineNo ?? 0) + 1, productId: p.id, customerOrderItemId: orderItem?.id ?? null, quantity: qc.value.toFixed(3), unitPrice: new Decimal(price).toFixed(4), reason: v.reason, condition: v.condition, locationId: location.id, note: v.note },
    });
    await audit(tx, ctx.organizationId, actorOf(ctx), id, "ITEM_ADD", { lineNo: item.lineNo, articleNumber: p.articleNumber, quantity: qc.value.toFixed(3), unitPrice: new Decimal(price).toFixed(4), reason: v.reason, condition: v.condition, location: location.code });
  });
  return getCustomerReturn(ctx, id);
}

export async function updateCustomerReturnItem(ctx: InventoryContext, id: string, itemId: string, input: unknown): Promise<CustomerReturnView> {
  requirePermission(ctx, "return.customer");
  const v = parse(customerReturnItemUpdateSchema, input);
  const r = await loadDraft(ctx, id);
  const item = r.items.find((i) => i.id === itemId);
  if (!item) throw new NotFoundError("Position nicht gefunden.");
  const qc = checkQuantity(v.quantity, { unitDecimals: item.product.baseUnit.decimals, unitLabel: item.product.baseUnit.name });
  if (!qc.ok) throw new ValidationError(qc.message, { quantity: [qc.message] });
  if (item.customerOrderItem) {
    const already = (await returnedForOrder(db, r.customerOrder!.id, { countStatuses: ["POSTED", "DRAFT"], excludeItemId: item.id })).get(item.customerOrderItem.id) ?? new Decimal(0);
    assertReturnable({ articleNumber: item.product.articleNumber, unit: item.product.baseUnit.code, delivered: item.customerOrderItem.deliveredQuantity, already }, qc.value);
  }
  const location = await resolveLocation(r, v.locationId, null);
  await db.$transaction(async (tx) => {
    await touchDraft(tx, id);
    await tx.customerReturnItem.update({ where: { id: itemId }, data: { quantity: qc.value.toFixed(3), unitPrice: v.unitPrice, reason: v.reason, condition: v.condition, locationId: location.id, note: v.note } });
    await audit(tx, ctx.organizationId, actorOf(ctx), id, "ITEM_UPDATE", { lineNo: item.lineNo, articleNumber: item.product.articleNumber, quantity: qc.value.toFixed(3), unitPrice: v.unitPrice, reason: v.reason, condition: v.condition, location: location.code });
  });
  return getCustomerReturn(ctx, id);
}

export async function removeCustomerReturnItem(ctx: InventoryContext, id: string, itemId: string): Promise<CustomerReturnView> {
  requirePermission(ctx, "return.customer");
  const r = await loadDraft(ctx, id);
  const item = r.items.find((i) => i.id === itemId);
  if (!item) throw new NotFoundError("Position nicht gefunden.");
  await db.$transaction(async (tx) => {
    await touchDraft(tx, id);
    await tx.customerReturnItem.delete({ where: { id: itemId } });
    await audit(tx, ctx.organizationId, actorOf(ctx), id, "ITEM_REMOVE", { lineNo: item.lineNo, articleNumber: item.product.articleNumber });
  });
  return getCustomerReturn(ctx, id);
}

// ─────────────────────────────────────────────────────────────
// Buchen und Verwerfen
// ─────────────────────────────────────────────────────────────

export type CustomerReturnPostResult = CustomerReturnView & { replayed: boolean; warnings: StockIssue[] };

/**
 * Bucht die Retoure: Ware je Zustand in den Bestand (Buchung „Kundenretoure“). Idempotent: eine
 * Wiederholung (Doppelklick, Netzabbruch) liefert den gebuchten Beleg ohne zweite Buchung.
 */
export async function postCustomerReturn(ctx: InventoryContext, id: string, clock: Clock = {}): Promise<CustomerReturnPostResult> {
  requirePermission(ctx, "return.customer");
  const now = clock.now ?? new Date();
  const r = await loadRow(ctx.organizationId, id);
  if (r.status === "POSTED") return { ...(await toView(r)), replayed: true, warnings: [] };
  if (r.status !== "DRAFT") throw new ConflictError("Eine verworfene Kundenretoure kann nicht gebucht werden.", { status: r.status });
  if (!r.items.length) throw new ValidationError("Bitte mindestens eine Position erfassen.", { _form: ["Keine Positionen."] });
  const actor = actorOf(ctx);
  const result = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM customer_returns WHERE id = ${id}::uuid FOR UPDATE`;
    const fresh = await loadRow(ctx.organizationId, id, tx);
    if (fresh.status === "POSTED") return null;
    if (fresh.status !== "DRAFT") throw new ConflictError("Die Kundenretoure wurde zwischenzeitlich verworfen. Bitte neu laden.");
    if (fresh.customerOrder) {
      // Gleichzeitige Retouren zum selben Auftrag nacheinander prüfen
      await tx.$queryRaw`SELECT id FROM customer_orders WHERE id = ${fresh.customerOrder.id}::uuid FOR UPDATE`;
      const posted = await returnedForOrder(tx, fresh.customerOrder.id, { countStatuses: ["POSTED"] });
      const own = new Map<string, Decimal>();
      for (const i of fresh.items) if (i.customerOrderItemId) own.set(i.customerOrderItemId, (own.get(i.customerOrderItemId) ?? new Decimal(0)).plus(i.quantity.toString()));
      for (const [itemId, q] of own) {
        const oi = fresh.customerOrder.items.find((x) => x.id === itemId)!;
        assertReturnable({ articleNumber: oi.product.articleNumber, unit: oi.product.baseUnit.code, delivered: oi.deliveredQuantity, already: posted.get(itemId) ?? new Decimal(0) }, q);
      }
    }
    const posting = await postStockTx(tx, {
      organizationId: ctx.organizationId,
      type: "CUSTOMER_RETURN",
      idempotencyKey: `KR-POST:${id}`,
      sourceType: "CustomerReturn",
      sourceId: id,
      reason: `Kundenretoure ${fresh.number}${fresh.customerOrder ? ` zu ${fresh.customerOrder.number}` : ""}`,
      note: fresh.note,
      lines: fresh.items.map((i) => ({ productId: i.productId, locationId: i.locationId, bucket: CONDITION_BUCKET[i.condition], quantity: i.quantity.toString() })),
      actor,
      now,
    });
    const u = await tx.customerReturn.updateMany({ where: { id, status: "DRAFT" }, data: { status: "POSTED", postedAt: now, postedByName: ctx.userName, postingId: posting.postingId, version: { increment: 1 } } });
    if (u.count === 0) throw new ConflictError("Die Kundenretoure wurde zwischenzeitlich geändert. Bitte neu laden.");
    await audit(tx, ctx.organizationId, actor, id, "POST", { postingId: posting.postingId, total: returnTotal(fresh.items.map((i) => ({ quantity: i.quantity.toString(), unitPrice: i.unitPrice.toString() }))), lines: fresh.items.length });
    return posting;
  }, TX_OPTIONS);
  return { ...(await getCustomerReturn(ctx, id)), replayed: result === null, warnings: result?.warnings ?? [] };
}

export async function cancelCustomerReturn(ctx: InventoryContext, id: string, input: unknown, clock: Clock = {}): Promise<CustomerReturnView> {
  requirePermission(ctx, "return.customer");
  const now = clock.now ?? new Date();
  const v = parse(returnCancelSchema, input);
  const r = await loadRow(ctx.organizationId, id);
  if (r.status === "CANCELLED") return toView(r);
  if (r.status !== "DRAFT") {
    throw new ConflictError(`Eine gebuchte Kundenretoure kann nicht verworfen werden (Status „${CUSTOMER_RETURN_STATUS_LABELS[r.status]}“). Ware, die nicht wieder verkauft wird, bitte über eine Lieferantenretoure oder Abschrift ausbuchen.`, { reason: "POSTED" });
  }
  await db.$transaction(async (tx) => {
    const u = await tx.customerReturn.updateMany({ where: { id, status: "DRAFT" }, data: { status: "CANCELLED", cancelledAt: now, cancelledByName: ctx.userName, cancelReason: v.reason, version: { increment: 1 } } });
    if (u.count === 0) throw new ConflictError("Die Kundenretoure wurde zwischenzeitlich gebucht. Bitte neu laden.");
    await audit(tx, ctx.organizationId, actorOf(ctx), id, "CANCEL", { reason: v.reason });
  });
  return getCustomerReturn(ctx, id);
}
