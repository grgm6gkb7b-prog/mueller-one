import Decimal from "decimal.js";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { ConflictError, NotFoundError, ValidationError } from "@/server/errors";
import { actorOf, isUuid, parse, type Clock, type InventoryContext } from "@/modules/inventory/context";
import { postStockTx, TX_OPTIONS, type Actor, type StockIssue } from "@/modules/inventory/ledger";
import { nextDocumentNumber } from "@/modules/inventory/numbers";
import { checkQuantity } from "@/modules/inventory/quantity";
import { pricingProductInclude, supplierCosts } from "@/modules/pricing/data";
import { creditDifference, lineValue, returnable, returnedByRef, returnTotal } from "./calc";
import { suggestedBucket, SUPPLIER_BUCKET_LABELS, SUPPLIER_RETURN_STATUS_LABELS, type ReturnReason, type SupplierReturnBucket, type SupplierReturnStatus } from "./labels";
import { returnCancelSchema, returnListQuerySchema, supplierCreditSchema, supplierReturnCreateSchema, supplierReturnItemCreateSchema, supplierReturnItemUpdateSchema, supplierReturnUpdateSchema } from "./schema";

/**
 * Lieferantenretouren (Rücksendung an den Lieferanten).
 *
 * Ablauf: Rücksendung erfassen (mit oder ohne Wareneingang) → Positionen mit Grund, Lagerplatz und
 * Bestandsart → versenden. Der Versand bucht die Ware aus (Buchung „Lieferantenretoure“, nur aus
 * vorhandenem Bestand). Danach wird die Gutschrift des Lieferanten erfasst und mit dem erwarteten
 * Wert (Menge × Netto-Einkaufspreis) verglichen.
 *
 * Mit Wareneingangsbezug kann höchstens die gelieferte Menge (einwandfrei + beschädigt) abzüglich
 * bereits zurückgesendeter Mengen zurückgehen. Ein Wareneingang mit Rücksendungen kann nicht mehr
 * storniert werden (Prüfung im Wareneingang).
 */

type Tx = Prisma.TransactionClient;
type Client = Tx | typeof db;
const COUNTED: readonly SupplierReturnStatus[] = ["DRAFT", "SHIPPED", "CREDITED"];
const SENT: readonly SupplierReturnStatus[] = ["SHIPPED", "CREDITED"];
const fmtQty = (v: Decimal.Value) => Number(new Decimal(v).toFixed(3)).toLocaleString("de-DE", { maximumFractionDigits: 3 });

const returnInclude = {
  supplier: true,
  goodsReceipt: { include: { items: { include: { product: { include: { baseUnit: true } }, location: true, purchaseOrderItem: true } } } },
  items: {
    orderBy: { lineNo: "asc" },
    include: { product: { include: { baseUnit: true } }, location: true, goodsReceiptItem: true },
  },
} satisfies Prisma.SupplierReturnInclude;
type ReturnRow = Prisma.SupplierReturnGetPayload<{ include: typeof returnInclude }>;

export type SupplierReturnItemView = {
  id: string;
  lineNo: number;
  productId: string;
  articleNumber: string;
  name: string;
  supplierArticleNumber: string | null;
  unit: string;
  decimals: number;
  goodsReceiptItemId: string | null;
  quantity: string;
  unitPrice: string;
  value: string;
  reason: ReturnReason;
  locationId: string;
  locationCode: string;
  bucket: SupplierReturnBucket;
  /** Bestand am Lagerplatz in der Bestandsart (nur im Entwurf) */
  available: string | null;
  note: string | null;
};

export type SupplierReturnView = {
  id: string;
  number: string;
  status: SupplierReturnStatus;
  supplier: { id: string; supplierNumber: string; name: string; addressLines: string[]; email: string | null };
  receipt: { id: string; number: string; deliveryNoteNumber: string } | null;
  /** Rücksendbare Wareneingangspositionen (nur im Entwurf mit Wareneingangsbezug) */
  receiptLines: { itemId: string; productId: string; articleNumber: string; name: string; unit: string; locationId: string; locationCode: string; received: string; damaged: string; returned: string; returnable: string }[];
  rmaNumber: string | null;
  note: string | null;
  version: number;
  items: SupplierReturnItemView[];
  expectedCredit: string;
  creditNoteNumber: string | null;
  creditedAmount: string | null;
  creditDifference: string | null;
  postingId: string | null;
  createdByName: string;
  createdAt: string;
  shippedAt: string | null;
  shippedByName: string | null;
  creditedAt: string | null;
  creditedByName: string | null;
  cancelledAt: string | null;
  cancelledByName: string | null;
  cancelReason: string | null;
  /** Aktive Lagerplätze (Auswahl im Entwurf) */
  locations: { id: string; code: string; storeName: string }[];
  history: { id: string; action: string; changes: Record<string, unknown>; userName: string | null; createdAt: string }[];
};

const address = (a: { street: string | null; postalCode: string | null; city: string | null }) =>
  [a.street, [a.postalCode, a.city].filter(Boolean).join(" ")].filter((x): x is string => Boolean(x && x.trim()));

async function loadRow(organizationId: string, id: string, client: Client = db): Promise<ReturnRow> {
  if (!isUuid(id)) throw new NotFoundError("Lieferantenretoure nicht gefunden.");
  const r = await client.supplierReturn.findFirst({ where: { id, organizationId }, include: returnInclude });
  if (!r) throw new NotFoundError("Lieferantenretoure nicht gefunden.");
  return r;
}

async function activeLocations(organizationId: string) {
  const rows = await db.warehouseLocation.findMany({ where: { isActive: true, warehouse: { isActive: true, store: { organizationId } } }, include: { warehouse: { include: { store: true } } }, orderBy: { code: "asc" } });
  return rows.map((l) => ({ id: l.id, code: l.code, storeName: l.warehouse.store.name }));
}

/** Bereits zurückgesendete Mengen je Wareneingangsposition */
async function returnedForReceipt(client: Client, receiptId: string, opts: { countStatuses: readonly SupplierReturnStatus[]; excludeItemId?: string }) {
  const rows = await client.supplierReturnItem.findMany({
    where: { goodsReceiptItem: { receiptId }, return: { status: { in: [...opts.countStatuses] } } },
    select: { id: true, goodsReceiptItemId: true, quantity: true, return: { select: { status: true } } },
  });
  return returnedByRef(
    rows.map((r) => ({ id: r.id, refId: r.goodsReceiptItemId, quantity: r.quantity.toString(), status: r.return.status })),
    opts,
  );
}

async function balance(client: Client, productId: string, locationId: string, bucket: SupplierReturnBucket) {
  const b = await client.stockBalance.findFirst({ where: { productId, locationId, bucket } });
  return new Decimal(b?.quantity.toString() ?? "0");
}

async function toView(r: ReturnRow): Promise<SupplierReturnView> {
  const supplierArticles = new Map(
    (await db.supplierProduct.findMany({ where: { supplierId: r.supplierId, productId: { in: r.items.map((i) => i.productId) } }, select: { productId: true, supplierArticleNumber: true } })).map((s) => [s.productId, s.supplierArticleNumber]),
  );
  const draft = r.status === "DRAFT";
  const items: SupplierReturnItemView[] = await Promise.all(
    r.items.map(async (i) => ({
      id: i.id,
      lineNo: i.lineNo,
      productId: i.productId,
      articleNumber: i.product.articleNumber,
      name: i.product.name,
      supplierArticleNumber: supplierArticles.get(i.productId) ?? null,
      unit: i.product.baseUnit.code,
      decimals: i.product.baseUnit.decimals,
      goodsReceiptItemId: i.goodsReceiptItemId,
      quantity: i.quantity.toFixed(3),
      unitPrice: i.unitPrice.toFixed(4),
      value: lineValue(i.quantity.toString(), i.unitPrice.toString()),
      reason: i.reason,
      locationId: i.locationId,
      locationCode: i.location.code,
      bucket: i.bucket as SupplierReturnBucket,
      available: draft ? (await balance(db, i.productId, i.locationId, i.bucket as SupplierReturnBucket)).toFixed(3) : null,
      note: i.note,
    })),
  );
  let receiptLines: SupplierReturnView["receiptLines"] = [];
  if (r.goodsReceipt && draft) {
    const returned = await returnedForReceipt(db, r.goodsReceipt.id, { countStatuses: COUNTED });
    receiptLines = r.goodsReceipt.items
      .filter((i) => !i.rejected && i.receivedQuantity.plus(i.damagedQuantity).gt(0))
      .map((i) => {
        const done = (returned.get(i.id) ?? new Decimal(0)).toFixed(3);
        return {
          itemId: i.id,
          productId: i.productId,
          articleNumber: i.product.articleNumber,
          name: i.product.name,
          unit: i.product.baseUnit.code,
          locationId: i.locationId,
          locationCode: i.location.code,
          received: i.receivedQuantity.toFixed(3),
          damaged: i.damagedQuantity.toFixed(3),
          returned: done,
          returnable: returnable(i.receivedQuantity.plus(i.damagedQuantity).toString(), done),
        };
      })
      .sort((a, b) => a.articleNumber.localeCompare(b.articleNumber));
  }
  const expected = returnTotal(items);
  const [locations, history] = await Promise.all([
    draft ? activeLocations(r.organizationId) : Promise.resolve([]),
    db.auditLog.findMany({ where: { organizationId: r.organizationId, entityType: "SupplierReturn", entityId: r.id }, orderBy: { createdAt: "desc" }, take: 100 }),
  ]);
  return {
    id: r.id,
    number: r.number,
    status: r.status,
    supplier: { id: r.supplier.id, supplierNumber: r.supplier.supplierNumber, name: r.supplier.name, addressLines: address(r.supplier), email: r.supplier.email },
    receipt: r.goodsReceipt ? { id: r.goodsReceipt.id, number: r.goodsReceipt.number, deliveryNoteNumber: r.goodsReceipt.deliveryNoteNumber } : null,
    receiptLines,
    rmaNumber: r.rmaNumber,
    note: r.note,
    version: r.version,
    items,
    expectedCredit: expected,
    creditNoteNumber: r.creditNoteNumber,
    creditedAmount: r.creditedAmount?.toFixed(2) ?? null,
    creditDifference: r.creditedAmount ? creditDifference(expected, r.creditedAmount.toString()) : null,
    postingId: r.postingId,
    createdByName: r.createdByName,
    createdAt: r.createdAt.toISOString(),
    shippedAt: r.shippedAt?.toISOString() ?? null,
    shippedByName: r.shippedByName,
    creditedAt: r.creditedAt?.toISOString() ?? null,
    creditedByName: r.creditedByName,
    cancelledAt: r.cancelledAt?.toISOString() ?? null,
    cancelledByName: r.cancelledByName,
    cancelReason: r.cancelReason,
    locations,
    history: history.map((h) => ({ id: h.id, action: h.action, changes: h.changes as Record<string, unknown>, userName: h.userName, createdAt: h.createdAt.toISOString() })),
  };
}

export async function getSupplierReturn(ctx: InventoryContext, id: string): Promise<SupplierReturnView> {
  requirePermission(ctx, "return.read");
  return toView(await loadRow(ctx.organizationId, id));
}

const audit = (tx: Client, organizationId: string, actor: Actor, id: string, action: string, changes: Record<string, unknown> = {}) =>
  tx.auditLog.create({ data: { organizationId, entityType: "SupplierReturn", entityId: id, action, changes: changes as Prisma.InputJsonValue, userId: actor.userId, userName: actor.userName } });

// ─────────────────────────────────────────────────────────────
// Übersicht
// ─────────────────────────────────────────────────────────────

export type SupplierReturnSummary = {
  id: string;
  number: string;
  status: SupplierReturnStatus;
  supplierLabel: string;
  receiptNumber: string | null;
  rmaNumber: string | null;
  lines: number;
  expectedCredit: string;
  creditedAmount: string | null;
  createdAt: string;
  shippedAt: string | null;
  /** Versendet und seit mehr als 30 Tagen ohne Gutschrift */
  creditOverdue: boolean;
};

export async function listSupplierReturns(ctx: InventoryContext, rawQuery: unknown = {}, clock: Clock = {}): Promise<{ items: SupplierReturnSummary[]; counts: Record<string, number>; openCredit: string }> {
  requirePermission(ctx, "return.read");
  const now = clock.now ?? new Date();
  const q = parse(returnListQuerySchema, rawQuery);
  const status = (["DRAFT", "SHIPPED", "CREDITED", "CANCELLED"] as const).find((s) => s === q.status);
  const where: Prisma.SupplierReturnWhereInput = {
    organizationId: ctx.organizationId,
    ...(status ? { status } : {}),
    ...(q.q
      ? {
          OR: [
            { number: { contains: q.q, mode: "insensitive" } },
            { rmaNumber: { contains: q.q, mode: "insensitive" } },
            { creditNoteNumber: { contains: q.q, mode: "insensitive" } },
            { supplier: { name: { contains: q.q, mode: "insensitive" } } },
            { goodsReceipt: { number: { contains: q.q, mode: "insensitive" } } },
            { items: { some: { product: { OR: [{ articleNumber: { contains: q.q, mode: "insensitive" } }, { name: { contains: q.q, mode: "insensitive" } }] } } } },
          ],
        }
      : {}),
  };
  const [rows, grouped, open] = await Promise.all([
    db.supplierReturn.findMany({ where, include: { supplier: true, goodsReceipt: { select: { number: true } }, items: { select: { quantity: true, unitPrice: true } } }, orderBy: [{ createdAt: "desc" }, { number: "desc" }], take: 300 }),
    db.supplierReturn.groupBy({ by: ["status"], where: { organizationId: ctx.organizationId }, _count: { _all: true } }),
    db.supplierReturn.findMany({ where: { organizationId: ctx.organizationId, status: "SHIPPED" }, select: { items: { select: { quantity: true, unitPrice: true } } } }),
  ]);
  const total = (items: { quantity: Prisma.Decimal; unitPrice: Prisma.Decimal }[]) => returnTotal(items.map((i) => ({ quantity: i.quantity.toString(), unitPrice: i.unitPrice.toString() })));
  return {
    items: rows.map((r) => ({
      id: r.id,
      number: r.number,
      status: r.status,
      supplierLabel: `${r.supplier.supplierNumber} ${r.supplier.name}`,
      receiptNumber: r.goodsReceipt?.number ?? null,
      rmaNumber: r.rmaNumber,
      lines: r.items.length,
      expectedCredit: total(r.items),
      creditedAmount: r.creditedAmount?.toFixed(2) ?? null,
      createdAt: r.createdAt.toISOString(),
      shippedAt: r.shippedAt?.toISOString() ?? null,
      creditOverdue: r.status === "SHIPPED" && r.shippedAt !== null && now.getTime() - r.shippedAt.getTime() > 30 * 86_400_000,
    })),
    counts: Object.fromEntries(grouped.map((g) => [g.status, g._count._all])),
    openCredit: open.reduce((s, r) => s.plus(total(r.items)), new Decimal(0)).toFixed(2),
  };
}

// ─────────────────────────────────────────────────────────────
// Erfassung
// ─────────────────────────────────────────────────────────────

export async function createSupplierReturn(ctx: InventoryContext, input: unknown, clock: Clock = {}): Promise<SupplierReturnView> {
  requirePermission(ctx, "return.supplier");
  const now = clock.now ?? new Date();
  const v = parse(supplierReturnCreateSchema, input);
  let supplierId = v.supplierId;
  if (v.goodsReceiptId) {
    const gr = await db.goodsReceipt.findFirst({ where: { id: v.goodsReceiptId, organizationId: ctx.organizationId } });
    if (!gr) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { goodsReceiptId: ["Wareneingang nicht gefunden."] });
    if (gr.status !== "POSTED") throw new ValidationError(`Wareneingang ${gr.number} ist nicht gebucht. Zurückgesendet werden kann nur gebuchte Ware.`, { goodsReceiptId: ["Wareneingang nicht gebucht."] });
    if (supplierId && supplierId !== gr.supplierId) throw new ValidationError("Der Wareneingang stammt von einem anderen Lieferanten.", { supplierId: ["Lieferant passt nicht zum Wareneingang."] });
    supplierId = gr.supplierId;
  }
  const supplier = await db.supplier.findFirst({ where: { id: supplierId!, organizationId: ctx.organizationId } });
  if (!supplier) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { supplierId: ["Lieferant nicht gefunden."] });
  const id = await db.$transaction(async (tx) => {
    const number = await nextDocumentNumber(tx, ctx.organizationId, "LR", now);
    const r = await tx.supplierReturn.create({
      data: { organizationId: ctx.organizationId, number, supplierId: supplier.id, goodsReceiptId: v.goodsReceiptId, rmaNumber: v.rmaNumber, note: v.note, createdById: ctx.userId, createdByName: ctx.userName, createdAt: now },
    });
    await audit(tx, ctx.organizationId, actorOf(ctx), r.id, "CREATE", { number, supplierId: supplier.id, goodsReceiptId: v.goodsReceiptId });
    return r.id;
  });
  return getSupplierReturn(ctx, id);
}

/** Rücksendenummer und Hinweis sind auch nach dem Versand änderbar (RMA kommt oft später). */
export async function updateSupplierReturn(ctx: InventoryContext, id: string, input: unknown): Promise<SupplierReturnView> {
  requirePermission(ctx, "return.supplier");
  const v = parse(supplierReturnUpdateSchema, input);
  const r = await loadRow(ctx.organizationId, id);
  if (r.status !== "DRAFT" && r.status !== "SHIPPED") throw new ConflictError(`Die Lieferantenretoure ist im Status „${SUPPLIER_RETURN_STATUS_LABELS[r.status]}“ und kann nicht mehr geändert werden.`, { status: r.status });
  await db.$transaction(async (tx) => {
    const u = await tx.supplierReturn.updateMany({ where: { id, version: v.version, status: { in: ["DRAFT", "SHIPPED"] } }, data: { rmaNumber: v.rmaNumber, note: v.note, version: { increment: 1 } } });
    if (u.count === 0) throw new ConflictError("Die Lieferantenretoure wurde zwischenzeitlich geändert. Bitte neu laden.", { reason: "STALE_VERSION" });
    await audit(tx, ctx.organizationId, actorOf(ctx), id, "UPDATE", { rmaNumber: v.rmaNumber, note: v.note });
  });
  return getSupplierReturn(ctx, id);
}

async function loadDraft(ctx: InventoryContext, id: string) {
  const r = await loadRow(ctx.organizationId, id);
  if (r.status !== "DRAFT") throw new ConflictError(`Die Lieferantenretoure ist im Status „${SUPPLIER_RETURN_STATUS_LABELS[r.status]}“. Positionen sind nur in der Erfassung änderbar.`, { reason: "NOT_EDITABLE", status: r.status });
  return r;
}

async function touchDraft(tx: Tx, id: string) {
  const u = await tx.supplierReturn.updateMany({ where: { id, status: "DRAFT" }, data: { version: { increment: 1 } } });
  if (u.count === 0) throw new ConflictError("Die Lieferantenretoure wurde zwischenzeitlich versendet oder verworfen. Bitte neu laden.");
}

function assertReturnable(item: { articleNumber: string; unit: string; delivered: Decimal; already: Decimal }, quantity: Decimal) {
  const max = new Decimal(returnable(item.delivered, item.already));
  if (quantity.gt(max)) {
    const msg = max.isZero()
      ? `Von ${item.articleNumber} ist die gesamte gelieferte Menge bereits zurückgesendet oder in einer offenen Rücksendung erfasst.`
      : `Höchstens ${fmtQty(max)} ${item.unit} rücksendbar (geliefert ${fmtQty(item.delivered)}, bereits zurück bzw. in offenen Rücksendungen ${fmtQty(item.already)}).`;
    throw new ValidationError(`${item.articleNumber}: ${msg}`, { quantity: [msg] });
  }
}

async function assertLocation(organizationId: string, locationId: string) {
  const l = await db.warehouseLocation.findFirst({ where: { id: locationId, warehouse: { store: { organizationId } } } });
  if (!l) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { locationId: ["Lagerplatz nicht gefunden."] });
  return l;
}

/** Netto-Einkaufspreis je Basiseinheit bei diesem Lieferanten (Listen-EK abzüglich Sofortrabatt) */
async function supplierPrice(organizationId: string, supplierId: string, productId: string) {
  const p = await db.product.findFirst({ where: { id: productId, organizationId }, include: pricingProductInclude });
  if (!p) return null;
  const costs = supplierCosts(p);
  return costs.find((c) => c.supplierId === supplierId)?.cost?.netPurchasePrice ?? null;
}

export async function addSupplierReturnItem(ctx: InventoryContext, id: string, input: unknown): Promise<SupplierReturnView> {
  requirePermission(ctx, "return.supplier");
  const v = parse(supplierReturnItemCreateSchema, input);
  const r = await loadDraft(ctx, id);
  let productId = v.productId;
  let grItem: NonNullable<ReturnRow["goodsReceipt"]>["items"][number] | null = null;
  if (v.goodsReceiptItemId) {
    grItem = r.goodsReceipt?.items.find((i) => i.id === v.goodsReceiptItemId) ?? null;
    if (!grItem || grItem.rejected) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { goodsReceiptItemId: ["Position gehört nicht zum Wareneingang dieser Rücksendung."] });
    productId = grItem.productId;
  } else if (r.goodsReceipt) {
    grItem = r.goodsReceipt.items.find((i) => i.productId === productId && !i.rejected) ?? null;
    if (!grItem) throw new ValidationError("Der Artikel wurde mit diesem Wareneingang nicht geliefert. Bitte eine Rücksendung ohne Wareneingangsbezug erfassen.", { productId: ["Artikel nicht im Wareneingang."] });
  }
  const p = await db.product.findFirst({ where: { id: productId!, organizationId: ctx.organizationId }, include: { baseUnit: true } });
  if (!p) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { productId: ["Artikel nicht gefunden."] });
  const qc = checkQuantity(v.quantity, { unitDecimals: p.baseUnit.decimals, unitLabel: p.baseUnit.name });
  if (!qc.ok) throw new ValidationError(qc.message, { quantity: [qc.message] });
  if (grItem) {
    const already = (await returnedForReceipt(db, r.goodsReceipt!.id, { countStatuses: COUNTED })).get(grItem.id) ?? new Decimal(0);
    assertReturnable({ articleNumber: p.articleNumber, unit: p.baseUnit.code, delivered: new Decimal(grItem.receivedQuantity.plus(grItem.damagedQuantity).toString()), already }, qc.value);
  }
  const bucket: SupplierReturnBucket = v.bucket ?? (grItem && grItem.damagedQuantity.gt(0) && grItem.receivedQuantity.isZero() ? "DAMAGED" : suggestedBucket(v.reason));
  let locationId = v.locationId ?? grItem?.locationId ?? null;
  if (!locationId) {
    // Lagerplatz mit dem meisten Bestand in der gewählten Bestandsart
    const best = await db.stockBalance.findFirst({ where: { organizationId: ctx.organizationId, productId: p.id, bucket, quantity: { gt: 0 } }, orderBy: { quantity: "desc" } });
    if (!best) throw new ValidationError(`Von ${p.articleNumber} ist kein Bestand „${SUPPLIER_BUCKET_LABELS[bucket]}“ vorhanden. Bitte Lagerplatz und Bestandsart angeben.`, { locationId: ["Kein Bestand gefunden."] });
    locationId = best.locationId;
  }
  const location = await assertLocation(ctx.organizationId, locationId);
  const price = v.unitPrice ?? (grItem?.purchaseOrderItem ? grItem.purchaseOrderItem.unitPrice.toFixed(4) : await supplierPrice(ctx.organizationId, r.supplierId, p.id));
  if (price === null) throw new ValidationError("Für diesen Artikel ist beim Lieferanten kein Einkaufspreis gepflegt. Bitte den Gutschriftsbetrag je Einheit angeben.", { unitPrice: ["Bitte einen Betrag je Einheit angeben."] });
  await db.$transaction(async (tx) => {
    await touchDraft(tx, id);
    const max = await tx.supplierReturnItem.aggregate({ where: { returnId: id }, _max: { lineNo: true } });
    const item = await tx.supplierReturnItem.create({
      data: { returnId: id, lineNo: (max._max.lineNo ?? 0) + 1, productId: p.id, goodsReceiptItemId: grItem?.id ?? null, quantity: qc.value.toFixed(3), unitPrice: new Decimal(price).toFixed(4), reason: v.reason, locationId: location.id, bucket, note: v.note },
    });
    await audit(tx, ctx.organizationId, actorOf(ctx), id, "ITEM_ADD", { lineNo: item.lineNo, articleNumber: p.articleNumber, quantity: qc.value.toFixed(3), unitPrice: new Decimal(price).toFixed(4), reason: v.reason, location: location.code, bucket });
  });
  return getSupplierReturn(ctx, id);
}

export async function updateSupplierReturnItem(ctx: InventoryContext, id: string, itemId: string, input: unknown): Promise<SupplierReturnView> {
  requirePermission(ctx, "return.supplier");
  const v = parse(supplierReturnItemUpdateSchema, input);
  const r = await loadDraft(ctx, id);
  const item = r.items.find((i) => i.id === itemId);
  if (!item) throw new NotFoundError("Position nicht gefunden.");
  const qc = checkQuantity(v.quantity, { unitDecimals: item.product.baseUnit.decimals, unitLabel: item.product.baseUnit.name });
  if (!qc.ok) throw new ValidationError(qc.message, { quantity: [qc.message] });
  if (item.goodsReceiptItem) {
    const already = (await returnedForReceipt(db, r.goodsReceipt!.id, { countStatuses: COUNTED, excludeItemId: item.id })).get(item.goodsReceiptItem.id) ?? new Decimal(0);
    assertReturnable({ articleNumber: item.product.articleNumber, unit: item.product.baseUnit.code, delivered: new Decimal(item.goodsReceiptItem.receivedQuantity.plus(item.goodsReceiptItem.damagedQuantity).toString()), already }, qc.value);
  }
  const location = await assertLocation(ctx.organizationId, v.locationId);
  await db.$transaction(async (tx) => {
    await touchDraft(tx, id);
    await tx.supplierReturnItem.update({ where: { id: itemId }, data: { quantity: qc.value.toFixed(3), unitPrice: v.unitPrice, reason: v.reason, locationId: location.id, bucket: v.bucket, note: v.note } });
    await audit(tx, ctx.organizationId, actorOf(ctx), id, "ITEM_UPDATE", { lineNo: item.lineNo, articleNumber: item.product.articleNumber, quantity: qc.value.toFixed(3), unitPrice: v.unitPrice, reason: v.reason, location: location.code, bucket: v.bucket });
  });
  return getSupplierReturn(ctx, id);
}

export async function removeSupplierReturnItem(ctx: InventoryContext, id: string, itemId: string): Promise<SupplierReturnView> {
  requirePermission(ctx, "return.supplier");
  const r = await loadDraft(ctx, id);
  const item = r.items.find((i) => i.id === itemId);
  if (!item) throw new NotFoundError("Position nicht gefunden.");
  await db.$transaction(async (tx) => {
    await touchDraft(tx, id);
    await tx.supplierReturnItem.delete({ where: { id: itemId } });
    await audit(tx, ctx.organizationId, actorOf(ctx), id, "ITEM_REMOVE", { lineNo: item.lineNo, articleNumber: item.product.articleNumber });
  });
  return getSupplierReturn(ctx, id);
}

// ─────────────────────────────────────────────────────────────
// Versand, Gutschrift, Verwerfen
// ─────────────────────────────────────────────────────────────

export type SupplierReturnShipResult = SupplierReturnView & { replayed: boolean; warnings: StockIssue[] };

/**
 * Versendet die Rücksendung: bucht die Ware aus der gewählten Bestandsart aus (Buchung
 * „Lieferantenretoure“). Nur vorhandener Bestand kann zurückgehen. Idempotent.
 */
export async function shipSupplierReturn(ctx: InventoryContext, id: string, clock: Clock = {}): Promise<SupplierReturnShipResult> {
  requirePermission(ctx, "return.supplier");
  const now = clock.now ?? new Date();
  const r = await loadRow(ctx.organizationId, id);
  if (r.status === "SHIPPED" || r.status === "CREDITED") return { ...(await toView(r)), replayed: true, warnings: [] };
  if (r.status !== "DRAFT") throw new ConflictError("Eine verworfene Lieferantenretoure kann nicht versendet werden.", { status: r.status });
  if (!r.items.length) throw new ValidationError("Bitte mindestens eine Position erfassen.", { _form: ["Keine Positionen."] });
  const actor = actorOf(ctx);
  const result = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM supplier_returns WHERE id = ${id}::uuid FOR UPDATE`;
    const fresh = await loadRow(ctx.organizationId, id, tx);
    if (fresh.status === "SHIPPED" || fresh.status === "CREDITED") return null;
    if (fresh.status !== "DRAFT") throw new ConflictError("Die Lieferantenretoure wurde zwischenzeitlich verworfen. Bitte neu laden.");
    if (fresh.goodsReceipt) {
      await tx.$queryRaw`SELECT id FROM goods_receipts WHERE id = ${fresh.goodsReceipt.id}::uuid FOR UPDATE`;
      const gr = await tx.goodsReceipt.findUniqueOrThrow({ where: { id: fresh.goodsReceipt.id } });
      if (gr.status !== "POSTED") throw new ConflictError(`Wareneingang ${gr.number} wurde storniert. Die Rücksendung bitte ohne Wareneingangsbezug neu erfassen.`);
      const sent = await returnedForReceipt(tx, fresh.goodsReceipt.id, { countStatuses: SENT });
      const own = new Map<string, Decimal>();
      for (const i of fresh.items) if (i.goodsReceiptItemId) own.set(i.goodsReceiptItemId, (own.get(i.goodsReceiptItemId) ?? new Decimal(0)).plus(i.quantity.toString()));
      for (const [itemId, q] of own) {
        const gi = fresh.goodsReceipt.items.find((x) => x.id === itemId)!;
        assertReturnable({ articleNumber: gi.product.articleNumber, unit: gi.product.baseUnit.code, delivered: new Decimal(gi.receivedQuantity.plus(gi.damagedQuantity).toString()), already: sent.get(itemId) ?? new Decimal(0) }, q);
      }
    }
    const posting = await postStockTx(tx, {
      organizationId: ctx.organizationId,
      type: "SUPPLIER_RETURN",
      idempotencyKey: `LR-SHIP:${id}`,
      sourceType: "SupplierReturn",
      sourceId: id,
      reason: `Lieferantenretoure ${fresh.number} an ${fresh.supplier.name}${fresh.rmaNumber ? ` (RMA ${fresh.rmaNumber})` : ""}`,
      note: fresh.note,
      lines: fresh.items.map((i) => ({ productId: i.productId, locationId: i.locationId, bucket: i.bucket as SupplierReturnBucket, quantity: new Decimal(i.quantity.toString()).neg() })),
      actor,
      now,
      negativeCheck: "STRICT",
    });
    const u = await tx.supplierReturn.updateMany({ where: { id, status: "DRAFT" }, data: { status: "SHIPPED", shippedAt: now, shippedByName: ctx.userName, postingId: posting.postingId, version: { increment: 1 } } });
    if (u.count === 0) throw new ConflictError("Die Lieferantenretoure wurde zwischenzeitlich geändert. Bitte neu laden.");
    await audit(tx, ctx.organizationId, actor, id, "SHIP", { postingId: posting.postingId, expectedCredit: returnTotal(fresh.items.map((i) => ({ quantity: i.quantity.toString(), unitPrice: i.unitPrice.toString() }))), lines: fresh.items.length });
    return posting;
  }, TX_OPTIONS);
  return { ...(await getSupplierReturn(ctx, id)), replayed: result === null, warnings: result?.warnings ?? [] };
}

export async function creditSupplierReturn(ctx: InventoryContext, id: string, input: unknown, clock: Clock = {}): Promise<SupplierReturnView> {
  requirePermission(ctx, "return.supplier");
  const now = clock.now ?? new Date();
  const v = parse(supplierCreditSchema, input);
  const r = await loadRow(ctx.organizationId, id);
  if (r.status === "CREDITED" && r.creditNoteNumber === v.creditNoteNumber) return toView(r);
  if (r.status !== "SHIPPED") {
    throw new ConflictError(r.status === "DRAFT" ? "Eine Gutschrift kann erst nach dem Versand erfasst werden." : `Die Lieferantenretoure ist im Status „${SUPPLIER_RETURN_STATUS_LABELS[r.status]}“.`, { status: r.status });
  }
  await db.$transaction(async (tx) => {
    const u = await tx.supplierReturn.updateMany({ where: { id, status: "SHIPPED" }, data: { status: "CREDITED", creditNoteNumber: v.creditNoteNumber, creditedAmount: v.creditedAmount, creditedAt: now, creditedByName: ctx.userName, version: { increment: 1 } } });
    if (u.count === 0) throw new ConflictError("Die Lieferantenretoure wurde zwischenzeitlich geändert. Bitte neu laden.");
    const expected = returnTotal(r.items.map((i) => ({ quantity: i.quantity.toString(), unitPrice: i.unitPrice.toString() })));
    await audit(tx, ctx.organizationId, actorOf(ctx), id, "CREDIT", { creditNoteNumber: v.creditNoteNumber, creditedAmount: v.creditedAmount, expected, difference: creditDifference(expected, v.creditedAmount) });
  });
  return getSupplierReturn(ctx, id);
}

export async function cancelSupplierReturn(ctx: InventoryContext, id: string, input: unknown, clock: Clock = {}): Promise<SupplierReturnView> {
  requirePermission(ctx, "return.supplier");
  const now = clock.now ?? new Date();
  const v = parse(returnCancelSchema, input);
  const r = await loadRow(ctx.organizationId, id);
  if (r.status === "CANCELLED") return toView(r);
  if (r.status !== "DRAFT") {
    throw new ConflictError("Eine versendete Rücksendung kann nicht verworfen werden. Schickt der Lieferant die Ware zurück, bitte als Wareneingang erfassen.", { reason: "SHIPPED", status: r.status });
  }
  await db.$transaction(async (tx) => {
    const u = await tx.supplierReturn.updateMany({ where: { id, status: "DRAFT" }, data: { status: "CANCELLED", cancelledAt: now, cancelledByName: ctx.userName, cancelReason: v.reason, version: { increment: 1 } } });
    if (u.count === 0) throw new ConflictError("Die Lieferantenretoure wurde zwischenzeitlich versendet. Bitte neu laden.");
    await audit(tx, ctx.organizationId, actorOf(ctx), id, "CANCEL", { reason: v.reason });
  });
  return getSupplierReturn(ctx, id);
}

/** Für den Wareneingang: offene oder versendete Rücksendungen, die ein Storno verhindern */
export async function activeReturnsForReceipt(client: Client, receiptId: string) {
  return client.supplierReturn.findMany({ where: { goodsReceiptId: receiptId, status: { not: "CANCELLED" } }, select: { id: true, number: true, status: true } });
}

/** Auswahl für das Anlegen: aktive Lieferanten und gebuchte Wareneingänge der letzten 180 Tage */
export async function supplierReturnFormOptions(ctx: InventoryContext, clock: Clock = {}) {
  requirePermission(ctx, "return.supplier");
  const since = new Date((clock.now ?? new Date()).getTime() - 180 * 86_400_000);
  const [suppliers, receipts] = await Promise.all([
    db.supplier.findMany({ where: { organizationId: ctx.organizationId, isActive: true }, orderBy: { name: "asc" }, select: { id: true, supplierNumber: true, name: true } }),
    db.goodsReceipt.findMany({ where: { organizationId: ctx.organizationId, status: "POSTED", postedAt: { gte: since } }, orderBy: { postedAt: "desc" }, take: 300, select: { id: true, number: true, supplierId: true, deliveryNoteNumber: true, postedAt: true } }),
  ]);
  return { suppliers, receipts: receipts.map((r) => ({ id: r.id, number: r.number, supplierId: r.supplierId, deliveryNoteNumber: r.deliveryNoteNumber, postedAt: r.postedAt?.toISOString() ?? null })) };
}
