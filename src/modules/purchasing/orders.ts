import Decimal from "decimal.js";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { isUuid, parse, type Clock, type InventoryContext } from "@/modules/inventory/context";
import { nextDocumentNumber } from "@/modules/inventory/numbers";
import { checkQuantity } from "@/modules/inventory/quantity";
import { baseQuantity, lineHints, lineValue, netPurchasePrice, openQuantity, orderValue, type LineHint } from "./calc";
import { conditionPrice, type TierCondition } from "./conditions-calc";
import { INCOMING_STATUSES, ORDER_STATUS_LABELS } from "./labels";
import { loadPurchasingSettings } from "./settings";
import { orderCloseSchema, orderConfirmSchema, orderCreateSchema, orderDecisionSchema, orderItemCreateSchema, orderItemUpdateSchema, orderListQuerySchema, orderUpdateSchema, type PurchaseOrderStatus } from "./schema";

/**
 * Bestellwesen: Bestellung anlegen (manuell oder aus dem Bestellvorschlag), Positionen pflegen,
 * übermitteln (ab Freigabeschwelle mit Vier-Augen-Freigabe), an den Lieferanten senden,
 * Auftragsbestätigung erfassen, Wareneingänge gegen die Bestellung buchen und Restmengen stornieren.
 *
 * Ablauf: Entwurf → (wartet auf Freigabe) → freigegeben → bestellt → teilweise / vollständig geliefert.
 * Abschluss mit Restmenge („Rest stornieren“) oder Storno ohne Lieferung. Statuswechsel sind
 * zusätzlich per Datenbank-Trigger abgesichert (Migration purchasing).
 */

type Tx = Prisma.TransactionClient;

export type OrderItemView = {
  id: string;
  lineNo: number;
  productId: string;
  articleNumber: string;
  name: string;
  productStatus: string;
  baseUnit: string;
  baseDecimals: number;
  supplierArticleNumber: string | null;
  orderUnitId: string;
  orderUnit: string;
  orderUnitFactor: string;
  orderQuantity: string;
  quantity: string;
  unitPrice: string;
  value: string;
  receivedQuantity: string;
  openQuantity: string;
  note: string | null;
  hints: LineHint[];
  unitOptions: { id: string; code: string; factor: string }[];
};

export type OrderView = {
  id: string;
  number: string;
  status: PurchaseOrderStatus;
  source: string;
  supplier: { id: string; label: string; name: string; supplierNumber: string; email: string | null; orderEmail: string | null; customerNumber: string | null; minOrderValue: string | null; freeFreightFrom: string | null; paymentTerms: string | null; isActive: boolean };
  deliveryLocationId: string;
  deliveryLocationLabel: string;
  expectedDeliveryDate: string | null;
  confirmationNumber: string | null;
  confirmedDeliveryDate: string | null;
  note: string | null;
  version: number;
  approvalRequired: boolean;
  approvalThreshold: string;
  createdByName: string;
  createdAt: string;
  submittedById: string | null;
  submittedByName: string | null;
  submittedAt: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  orderedByName: string | null;
  orderedAt: string | null;
  closedByName: string | null;
  closedAt: string | null;
  closeReason: string | null;
  rejectionComment: string | null;
  overdue: boolean;
  dueDate: string | null;
  items: OrderItemView[];
  totals: { lines: number; value: string; openValue: string; receivedLines: number };
  warnings: { code: string; message: string }[];
  receipts: { id: string; number: string; status: string; deliveryNoteNumber: string; postedAt: string | null; createdAt: string }[];
  /** Kundenauftrag, für den bestellt wird (Sonderbeschaffung) */
  customerOrder: { id: string; number: string; customerName: string } | null;
  history: { id: string; action: string; changes: Record<string, unknown>; userName: string | null; createdAt: string }[];
};

const orderInclude = {
  supplier: true,
  deliveryLocation: { include: { warehouse: { include: { store: true } } } },
  items: {
    orderBy: { lineNo: "asc" },
    include: {
      orderUnit: true,
      product: { include: { baseUnit: true, purchaseUnit: true, unitConversions: true, supplierProducts: { where: { isActive: true } }, supplierConditions: { where: { isActive: true, kind: "TIER_PRICE" } } } },
    },
  },
  goodsReceipts: { orderBy: { createdAt: "asc" } },
  customerOrder: { select: { id: true, number: true, customer: { select: { name: true } } } },
} satisfies Prisma.PurchaseOrderInclude;
type OrderRow = Prisma.PurchaseOrderGetPayload<{ include: typeof orderInclude }>;

export const productPurchaseInclude = { baseUnit: true, purchaseUnit: true, unitConversions: true, supplierProducts: { where: { isActive: true } }, supplierConditions: { where: { isActive: true, kind: "TIER_PRICE" } } } satisfies Prisma.ProductInclude;
type PurchaseProduct = Prisma.ProductGetPayload<{ include: typeof productPurchaseInclude }>;

const tierOf = (c: { id: string; minQuantity: Prisma.Decimal | null; netPrice: Prisma.Decimal | null; validFrom: Date | null; validTo: Date | null }): TierCondition => ({
  id: c.id,
  minQuantity: c.minQuantity!.toString(),
  netPrice: c.netPrice!.toString(),
  validFrom: c.validFrom?.toISOString().slice(0, 10) ?? null,
  validTo: c.validTo?.toISOString().slice(0, 10) ?? null,
});

/** Berliner Kalenderdatum als "YYYY-MM-DD" */
export function berlinDay(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}
const dateOnly = (v: Date | null) => v?.toISOString().slice(0, 10) ?? null;
const toDate = (s: string | null) => (s ? new Date(`${s}T00:00:00.000Z`) : null);

/**
 * Einkaufsdaten eines Artikels bei einem Lieferanten: mögliche Bestelleinheiten (Basiseinheit und
 * Einkaufseinheit mit Umrechnung), Verpackungseinheit, Mindestbestellmenge und Netto-EK.
 */
export function purchaseInfo(p: PurchaseProduct, supplierId: string) {
  const units = [{ id: p.baseUnitId, code: p.baseUnit.code, factor: "1", decimals: p.baseUnit.decimals }];
  const conv = p.purchaseUnitId && p.purchaseUnitId !== p.baseUnitId ? p.unitConversions.find((c) => c.fromUnitId === p.purchaseUnitId && c.toUnitId === p.baseUnitId) : undefined;
  if (conv && p.purchaseUnit) units.push({ id: p.purchaseUnitId!, code: p.purchaseUnit.code, factor: new Decimal(conv.factor.toString()).toString(), decimals: p.purchaseUnit.decimals });
  const link = p.supplierProducts.find((sp) => sp.supplierId === supplierId) ?? null;
  const listNet = link?.listPurchasePrice ? netPurchasePrice(link.listPurchasePrice.toString(), link.discountPercent?.toString() ?? null) : null;
  const tiers = p.supplierConditions.filter((c) => c.supplierId === supplierId).map(tierOf);
  const packSize = conv ? new Decimal(conv.factor.toString()).toFixed(3) : p.packagingQuantity && p.packagingQuantity.gt(0) ? p.packagingQuantity.toFixed(3) : null;
  return {
    units,
    defaultUnit: units[units.length - 1],
    packSize,
    minOrderQuantity: link?.minOrderQuantity ? link.minOrderQuantity.toFixed(3) : null,
    link,
    netPrice: listNet,
    /** Gültiger Netto-EK nach Konditionen (Staffel, befristeter Preis) für Menge und Tag, sonst Listen-EK */
    priceFor: (quantity: string, day: string) => conditionPrice({ listNet, tiers, quantity, day }),
    leadTimeDays: link?.leadTimeDays ?? null,
  };
}

function itemView(o: OrderRow, i: OrderRow["items"][number], day: string): OrderItemView {
  const info = purchaseInfo(i.product, o.supplierId);
  const quantity = i.quantity.toFixed(3);
  const unitPrice = i.unitPrice.toFixed(4);
  return {
    id: i.id,
    lineNo: i.lineNo,
    productId: i.productId,
    articleNumber: i.product.articleNumber,
    name: i.product.name,
    productStatus: i.product.status,
    baseUnit: i.product.baseUnit.code,
    baseDecimals: i.product.baseUnit.decimals,
    supplierArticleNumber: i.supplierArticleNumber,
    orderUnitId: i.orderUnitId,
    orderUnit: i.orderUnit.code,
    orderUnitFactor: new Decimal(i.orderUnitFactor.toString()).toString(),
    orderQuantity: i.orderQuantity.toFixed(3),
    quantity,
    unitPrice,
    value: lineValue(quantity, unitPrice),
    receivedQuantity: i.receivedQuantity.toFixed(3),
    openQuantity: openQuantity(quantity, i.receivedQuantity.toFixed(3)),
    note: i.note,
    hints: o.status === "DRAFT" ? lineHints({ quantity, minOrderQuantity: info.minOrderQuantity, packSize: info.packSize, linked: Boolean(info.link), unitPrice, condition: info.priceFor(quantity, day) }) : [],
    unitOptions: info.units.map((u) => ({ id: u.id, code: u.code, factor: u.factor })),
  };
}

const isOpenStatus = (s: PurchaseOrderStatus) => (INCOMING_STATUSES as readonly string[]).includes(s);

function dueDateOf(o: { confirmedDeliveryDate: Date | null; expectedDeliveryDate: Date | null }) {
  return dateOnly(o.confirmedDeliveryDate ?? o.expectedDeliveryDate);
}

async function toView(o: OrderRow, now: Date): Promise<OrderView> {
  const settings = await loadPurchasingSettings(o.organizationId);
  const items = o.items.map((i) => itemView(o, i, berlinDay(now)));
  const value = orderValue(items);
  const openValue = orderValue(items.map((i) => ({ quantity: i.openQuantity, unitPrice: i.unitPrice })));
  const warnings: OrderView["warnings"] = [];
  const s = o.supplier;
  if (o.status === "DRAFT" || o.status === "PENDING_APPROVAL") {
    if (s.minOrderValue && new Decimal(value).lt(s.minOrderValue.toString())) warnings.push({ code: "BELOW_MIN_ORDER_VALUE", message: `Mindestbestellwert ${Number(s.minOrderValue).toLocaleString("de-DE", { style: "currency", currency: "EUR" })} nicht erreicht.` });
    if (s.freeFreightFrom && new Decimal(value).lt(s.freeFreightFrom.toString())) {
      const gap = new Decimal(s.freeFreightFrom.toString()).minus(value).toFixed(2);
      warnings.push({ code: "BELOW_FREE_FREIGHT", message: `Noch ${Number(gap).toLocaleString("de-DE", { style: "currency", currency: "EUR" })} bis zur frachtfreien Lieferung.` });
    }
    if (!s.isActive) warnings.push({ code: "SUPPLIER_INACTIVE", message: "Der Lieferant ist deaktiviert." });
    if (o.status === "DRAFT" && new Decimal(value).gte(settings.approvalThreshold)) warnings.push({ code: "APPROVAL_NEEDED", message: `Bestellwert ab ${Number(settings.approvalThreshold).toLocaleString("de-DE", { style: "currency", currency: "EUR" })}: eine zweite Person muss freigeben.` });
  }
  const due = dueDateOf(o);
  const history = await db.auditLog.findMany({ where: { organizationId: o.organizationId, entityType: "PurchaseOrder", entityId: o.id }, orderBy: { createdAt: "desc" }, take: 100 });
  const l = o.deliveryLocation;
  return {
    id: o.id,
    number: o.number,
    status: o.status,
    source: o.source,
    supplier: { id: s.id, label: `${s.supplierNumber} ${s.name}`, name: s.name, supplierNumber: s.supplierNumber, email: s.email, orderEmail: s.orderEmail, customerNumber: s.customerNumber, minOrderValue: s.minOrderValue?.toFixed(2) ?? null, freeFreightFrom: s.freeFreightFrom?.toFixed(2) ?? null, paymentTerms: s.paymentTerms, isActive: s.isActive },
    deliveryLocationId: o.deliveryLocationId,
    deliveryLocationLabel: `${l.warehouse.store.code} · ${l.warehouse.code} · ${l.code}`,
    expectedDeliveryDate: dateOnly(o.expectedDeliveryDate),
    confirmationNumber: o.confirmationNumber,
    confirmedDeliveryDate: dateOnly(o.confirmedDeliveryDate),
    note: o.note,
    version: o.version,
    approvalRequired: o.approvalRequired,
    approvalThreshold: settings.approvalThreshold,
    createdByName: o.createdByName,
    createdAt: o.createdAt.toISOString(),
    submittedById: o.submittedById,
    submittedByName: o.submittedByName,
    submittedAt: o.submittedAt?.toISOString() ?? null,
    approvedByName: o.approvedByName,
    approvedAt: o.approvedAt?.toISOString() ?? null,
    orderedByName: o.orderedByName,
    orderedAt: o.orderedAt?.toISOString() ?? null,
    closedByName: o.closedByName,
    closedAt: o.closedAt?.toISOString() ?? null,
    closeReason: o.closeReason,
    rejectionComment: o.rejectionComment,
    overdue: isOpenStatus(o.status) && due !== null && due < berlinDay(now),
    dueDate: due,
    items,
    totals: { lines: items.length, value, openValue, receivedLines: items.filter((i) => Number(i.receivedQuantity) > 0).length },
    warnings,
    receipts: o.goodsReceipts.map((r) => ({ id: r.id, number: r.number, status: r.status, deliveryNoteNumber: r.deliveryNoteNumber, postedAt: r.postedAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString() })),
    customerOrder: o.customerOrder ? { id: o.customerOrder.id, number: o.customerOrder.number, customerName: o.customerOrder.customer.name } : null,
    history: history.map((h) => ({ id: h.id, action: h.action, changes: h.changes as Record<string, unknown>, userName: h.userName, createdAt: h.createdAt.toISOString() })),
  };
}

async function loadRow(organizationId: string, id: string, client: Tx | typeof db = db): Promise<OrderRow> {
  if (!isUuid(id)) throw new NotFoundError("Bestellung nicht gefunden.");
  const o = await client.purchaseOrder.findFirst({ where: { id, organizationId }, include: orderInclude });
  if (!o) throw new NotFoundError("Bestellung nicht gefunden.");
  return o;
}

export async function getOrder(ctx: InventoryContext, id: string, clock: Clock = {}): Promise<OrderView> {
  requirePermission(ctx, "purchase.read");
  return toView(await loadRow(ctx.organizationId, id), clock.now ?? new Date());
}

const audit = (tx: Tx, ctx: InventoryContext, id: string, action: string, changes: Record<string, unknown> = {}) =>
  tx.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "PurchaseOrder", entityId: id, action, changes: changes as Prisma.InputJsonValue, userId: ctx.userId, userName: ctx.userName } });

// ─────────────────────────────────────────────────────────────
// Übersicht
// ─────────────────────────────────────────────────────────────

export type OrderSummary = {
  id: string;
  number: string;
  status: PurchaseOrderStatus;
  source: string;
  supplierId: string;
  supplierLabel: string;
  lines: number;
  value: string;
  openValue: string;
  dueDate: string | null;
  overdue: boolean;
  createdAt: string;
  createdByName: string;
  submittedById: string | null;
};

const FILTER_STATUS: Record<string, PurchaseOrderStatus[] | undefined> = {
  OPEN: ["DRAFT", "PENDING_APPROVAL", ...INCOMING_STATUSES],
  DRAFT: ["DRAFT"],
  PENDING_APPROVAL: ["PENDING_APPROVAL"],
  TO_SEND: ["APPROVED"],
  IN_DELIVERY: ["ORDERED", "PARTIALLY_RECEIVED"],
  OVERDUE: [...INCOMING_STATUSES],
  DONE: ["RECEIVED", "CLOSED", "CANCELLED"],
  ALL: undefined,
};

export async function listOrders(ctx: InventoryContext, rawQuery: unknown = {}, clock: Clock = {}): Promise<{ items: OrderSummary[]; counts: Record<string, number> }> {
  requirePermission(ctx, "purchase.read");
  const q = parse(orderListQuerySchema, rawQuery);
  const now = clock.now ?? new Date();
  const today = berlinDay(now);
  const term = q.q;
  const rows = await db.purchaseOrder.findMany({
    where: {
      organizationId: ctx.organizationId,
      ...(q.supplierId ? { supplierId: q.supplierId } : {}),
      ...(term ? { OR: [{ number: { contains: term, mode: "insensitive" } }, { confirmationNumber: { contains: term, mode: "insensitive" } }, { supplier: { name: { contains: term, mode: "insensitive" } } }] } : {}),
    },
    include: { supplier: true, items: { select: { quantity: true, unitPrice: true, receivedQuantity: true } } },
    orderBy: { createdAt: "desc" },
    take: 1000,
  });
  const summaries: OrderSummary[] = rows.map((o) => {
    const due = dueDateOf(o);
    const lines = o.items.map((i) => ({ quantity: i.quantity.toFixed(3), unitPrice: i.unitPrice.toFixed(4), received: i.receivedQuantity.toFixed(3) }));
    return {
      id: o.id,
      number: o.number,
      status: o.status,
      source: o.source,
      supplierId: o.supplierId,
      supplierLabel: `${o.supplier.supplierNumber} ${o.supplier.name}`,
      lines: o.items.length,
      value: orderValue(lines),
      openValue: orderValue(lines.map((l) => ({ quantity: openQuantity(l.quantity, l.received), unitPrice: l.unitPrice }))),
      dueDate: due,
      overdue: isOpenStatus(o.status) && due !== null && due < today,
      createdAt: o.createdAt.toISOString(),
      createdByName: o.createdByName,
      submittedById: o.submittedById,
    };
  });
  const matches = (key: string, s: OrderSummary) => (key === "OVERDUE" ? s.overdue : !FILTER_STATUS[key] || FILTER_STATUS[key]!.includes(s.status));
  const counts = Object.fromEntries(Object.keys(FILTER_STATUS).map((k) => [k, summaries.filter((s) => matches(k, s)).length]));
  return { items: summaries.filter((s) => matches(q.status, s)).slice(0, 200), counts };
}

// ─────────────────────────────────────────────────────────────
// Anlegen und Bearbeiten (nur im Entwurf)
// ─────────────────────────────────────────────────────────────

async function assertLocation(organizationId: string, locationId: string) {
  const loc = await db.warehouseLocation.findFirst({ where: { id: locationId, isActive: true, warehouse: { store: { organizationId } } } });
  if (!loc) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { deliveryLocationId: ["Lagerplatz existiert nicht oder ist deaktiviert."] });
}

async function assertSupplier(organizationId: string, supplierId: string) {
  const s = await db.supplier.findFirst({ where: { id: supplierId, organizationId } });
  if (!s || !s.isActive) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { supplierId: ["Lieferant existiert nicht oder ist deaktiviert."] });
  return s;
}

/** Legt einen Bestellentwurf an (innerhalb einer Transaktion, z. B. aus dem Bestellvorschlag). */
export async function createOrderTx(
  tx: Tx,
  ctx: InventoryContext,
  v: { supplierId: string; deliveryLocationId: string; expectedDeliveryDate: string | null; note: string | null; source?: "MANUAL" | "SUGGESTION" | "CUSTOMER_ORDER"; customerOrderId?: string | null },
  now: Date,
) {
  const number = await nextDocumentNumber(tx, ctx.organizationId, "BE", now);
  const o = await tx.purchaseOrder.create({
    data: {
      organizationId: ctx.organizationId,
      number,
      supplierId: v.supplierId,
      deliveryLocationId: v.deliveryLocationId,
      expectedDeliveryDate: toDate(v.expectedDeliveryDate),
      note: v.note,
      source: v.source ?? "MANUAL",
      customerOrderId: v.customerOrderId ?? null,
      createdById: ctx.userId,
      createdByName: ctx.userName,
      createdAt: now,
    },
  });
  await audit(tx, ctx, o.id, "CREATE", { number, supplierId: v.supplierId, source: v.source ?? "MANUAL", ...(v.customerOrderId ? { customerOrderId: v.customerOrderId } : {}) });
  return o;
}

export async function createOrder(ctx: InventoryContext, input: unknown, clock: Clock = {}): Promise<OrderView> {
  requirePermission(ctx, "purchase.order");
  const now = clock.now ?? new Date();
  const v = parse(orderCreateSchema, input);
  await assertSupplier(ctx.organizationId, v.supplierId);
  await assertLocation(ctx.organizationId, v.deliveryLocationId);
  const o = await db.$transaction((tx) => createOrderTx(tx, ctx, v, now));
  return getOrder(ctx, o.id, clock);
}

async function loadDraft(ctx: InventoryContext, id: string) {
  const o = await loadRow(ctx.organizationId, id);
  if (o.status !== "DRAFT") throw new ConflictError(`Die Bestellung ist im Status „${ORDER_STATUS_LABELS[o.status]}“ und kann nicht mehr bearbeitet werden.`, { reason: "NOT_DRAFT", status: o.status });
  return o;
}

export async function updateOrder(ctx: InventoryContext, id: string, input: unknown, clock: Clock = {}): Promise<OrderView> {
  requirePermission(ctx, "purchase.order");
  const v = parse(orderUpdateSchema, input);
  await loadDraft(ctx, id);
  await assertLocation(ctx.organizationId, v.deliveryLocationId);
  await db.$transaction(async (tx) => {
    const u = await tx.purchaseOrder.updateMany({
      where: { id, status: "DRAFT", version: v.version },
      data: { deliveryLocationId: v.deliveryLocationId, expectedDeliveryDate: toDate(v.expectedDeliveryDate), note: v.note, version: { increment: 1 } },
    });
    if (u.count === 0) throw new ConflictError("Die Bestellung wurde zwischenzeitlich geändert. Bitte neu laden.", { reason: "STALE_VERSION" });
    await audit(tx, ctx, id, "UPDATE", { deliveryLocationId: v.deliveryLocationId, expectedDeliveryDate: v.expectedDeliveryDate, note: v.note });
  });
  return getOrder(ctx, id, clock);
}

/** Prüft Bestellmenge und Einheit und rechnet in die Basiseinheit um. */
function resolveLine(p: PurchaseProduct, supplierId: string, orderQuantity: string, orderUnitId: string | null) {
  const info = purchaseInfo(p, supplierId);
  const unit = orderUnitId ? info.units.find((u) => u.id === orderUnitId) : info.defaultUnit;
  if (!unit) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { orderUnitId: ["Diese Einheit ist für den Artikel nicht als Bestelleinheit hinterlegt."] });
  const qc = checkQuantity(orderQuantity, { unitDecimals: unit.decimals, unitLabel: unit.code });
  if (!qc.ok) throw new ValidationError(qc.message, { orderQuantity: [qc.message] });
  const quantity = baseQuantity(orderQuantity, unit.factor, p.baseUnit.decimals);
  if (quantity === null) {
    const msg = `Die Menge ergibt keine zulässige Menge in „${p.baseUnit.code}“ (1 ${unit.code} = ${Number(unit.factor).toLocaleString("de-DE")} ${p.baseUnit.code}).`;
    throw new ValidationError(msg, { orderQuantity: [msg] });
  }
  return { info, unit, quantity };
}

const PRODUCT_NOT_ORDERABLE = ["BLOCKED", "DELISTED"];

/** Fügt einem Entwurf eine Position hinzu (innerhalb einer Transaktion). */
export async function addItemTx(tx: Tx, orderId: string, supplierId: string, p: PurchaseProduct, v: { orderQuantity: string; orderUnitId: string | null; unitPrice: string | null; note: string | null }, day: string = berlinDay(new Date())) {
  if (PRODUCT_NOT_ORDERABLE.includes(p.status)) {
    throw new ValidationError(`Artikel ${p.articleNumber} ist ${p.status === "BLOCKED" ? "gesperrt" : "ausgelistet"} und kann nicht bestellt werden.`, { productId: ["Artikel kann nicht bestellt werden."] });
  }
  const { info, unit, quantity } = resolveLine(p, supplierId, v.orderQuantity, v.orderUnitId);
  const unitPrice = v.unitPrice ?? info.priceFor(quantity, day).price;
  if (unitPrice === null) {
    throw new ValidationError("Für diesen Artikel ist beim Lieferanten kein Einkaufspreis hinterlegt. Bitte den Netto-EK angeben.", { unitPrice: ["Bitte den Netto-EK je Basiseinheit angeben."] });
  }
  const existing = await tx.purchaseOrderItem.findFirst({ where: { orderId, productId: p.id } });
  if (existing) {
    throw new ValidationError(`Artikel ${p.articleNumber} steht bereits in Position ${existing.lineNo}. Bitte dort die Menge ändern.`, { productId: [`Bereits in Position ${existing.lineNo}.`] });
  }
  const maxLine = await tx.purchaseOrderItem.aggregate({ where: { orderId }, _max: { lineNo: true } });
  return tx.purchaseOrderItem.create({
    data: {
      orderId,
      lineNo: (maxLine._max.lineNo ?? 0) + 1,
      productId: p.id,
      supplierArticleNumber: info.link?.supplierArticleNumber ?? null,
      orderUnitId: unit.id,
      orderUnitFactor: unit.factor,
      orderQuantity: v.orderQuantity,
      quantity,
      unitPrice,
      note: v.note,
    },
  });
}

export async function loadPurchaseProduct(organizationId: string, productId: string, client: Tx | typeof db = db): Promise<PurchaseProduct> {
  const p = await client.product.findFirst({ where: { id: productId, organizationId }, include: productPurchaseInclude });
  if (!p) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { productId: ["Artikel nicht gefunden."] });
  return p;
}

export async function addOrderItem(ctx: InventoryContext, id: string, input: unknown, clock: Clock = {}): Promise<OrderView> {
  requirePermission(ctx, "purchase.order");
  const v = parse(orderItemCreateSchema, input);
  const o = await loadDraft(ctx, id);
  const p = await loadPurchaseProduct(ctx.organizationId, v.productId);
  await db.$transaction(async (tx) => {
    const locked = await tx.purchaseOrder.updateMany({ where: { id, status: "DRAFT" }, data: { version: { increment: 1 } } });
    if (locked.count === 0) throw new ConflictError("Die Bestellung wurde zwischenzeitlich übermittelt. Bitte neu laden.");
    const item = await addItemTx(tx, id, o.supplierId, p, v, berlinDay(clock.now ?? new Date()));
    await audit(tx, ctx, id, "ITEM_ADD", { lineNo: item.lineNo, productId: p.id, articleNumber: p.articleNumber, orderQuantity: v.orderQuantity, quantity: item.quantity.toFixed(3), unitPrice: item.unitPrice.toFixed(4) });
  });
  return getOrder(ctx, id, clock);
}

export async function updateOrderItem(ctx: InventoryContext, id: string, itemId: string, input: unknown, clock: Clock = {}): Promise<OrderView> {
  requirePermission(ctx, "purchase.order");
  const v = parse(orderItemUpdateSchema, input);
  const o = await loadDraft(ctx, id);
  const item = o.items.find((i) => i.id === itemId);
  if (!item) throw new NotFoundError("Position nicht gefunden.");
  const { unit, quantity } = resolveLine(item.product, o.supplierId, v.orderQuantity, v.orderUnitId);
  await db.$transaction(async (tx) => {
    const locked = await tx.purchaseOrder.updateMany({ where: { id, status: "DRAFT" }, data: { version: { increment: 1 } } });
    if (locked.count === 0) throw new ConflictError("Die Bestellung wurde zwischenzeitlich übermittelt. Bitte neu laden.");
    await tx.purchaseOrderItem.update({ where: { id: itemId }, data: { orderUnitId: unit.id, orderUnitFactor: unit.factor, orderQuantity: v.orderQuantity, quantity, unitPrice: v.unitPrice, note: v.note } });
    await audit(tx, ctx, id, "ITEM_UPDATE", {
      lineNo: item.lineNo,
      articleNumber: item.product.articleNumber,
      quantity: { old: item.quantity.toFixed(3), new: quantity },
      unitPrice: { old: item.unitPrice.toFixed(4), new: new Decimal(v.unitPrice).toFixed(4) },
    });
  });
  return getOrder(ctx, id, clock);
}

export async function removeOrderItem(ctx: InventoryContext, id: string, itemId: string, clock: Clock = {}): Promise<OrderView> {
  requirePermission(ctx, "purchase.order");
  const o = await loadDraft(ctx, id);
  const item = o.items.find((i) => i.id === itemId);
  if (!item) throw new NotFoundError("Position nicht gefunden.");
  await db.$transaction(async (tx) => {
    const locked = await tx.purchaseOrder.updateMany({ where: { id, status: "DRAFT" }, data: { version: { increment: 1 } } });
    if (locked.count === 0) throw new ConflictError("Die Bestellung wurde zwischenzeitlich übermittelt. Bitte neu laden.");
    await tx.purchaseOrderItem.delete({ where: { id: itemId } });
    await audit(tx, ctx, id, "ITEM_REMOVE", { lineNo: item.lineNo, articleNumber: item.product.articleNumber, quantity: item.quantity.toFixed(3) });
  });
  return getOrder(ctx, id, clock);
}

// ─────────────────────────────────────────────────────────────
// Übermitteln, Freigeben, Senden, Bestätigen
// ─────────────────────────────────────────────────────────────

/**
 * Übermittelt einen Entwurf: unter der Freigabeschwelle ist die Bestellung sofort freigegeben,
 * ab der Schwelle wartet sie auf die Freigabe durch eine zweite Person (Vier-Augen-Prinzip).
 */
export async function submitOrder(ctx: InventoryContext, id: string, clock: Clock = {}): Promise<OrderView> {
  requirePermission(ctx, "purchase.order");
  const now = clock.now ?? new Date();
  const o = await loadDraft(ctx, id);
  if (!o.items.length) throw new ValidationError("Die Bestellung hat keine Positionen.", { _form: ["Bitte mindestens eine Position erfassen."] });
  if (!o.supplier.isActive) throw new ValidationError("Der Lieferant ist deaktiviert.", { supplierId: ["Lieferant ist deaktiviert."] });
  const blocked = o.items.filter((i) => PRODUCT_NOT_ORDERABLE.includes(i.product.status));
  if (blocked.length) throw new ValidationError(`Gesperrte oder ausgelistete Artikel können nicht bestellt werden: ${blocked.map((i) => i.product.articleNumber).join(", ")}.`, { _form: ["Bitte die Positionen entfernen."] });
  const settings = await loadPurchasingSettings(ctx.organizationId);
  const value = orderValue(o.items.map((i) => ({ quantity: i.quantity.toFixed(3), unitPrice: i.unitPrice.toFixed(4) })));
  const approvalRequired = new Decimal(value).gte(settings.approvalThreshold);
  await db.$transaction(async (tx) => {
    const u = await tx.purchaseOrder.updateMany({
      where: { id, status: "DRAFT" },
      data: approvalRequired
        ? { status: "PENDING_APPROVAL", approvalRequired: true, submittedAt: now, submittedById: ctx.userId, submittedByName: ctx.userName, rejectionComment: null, version: { increment: 1 } }
        : { status: "APPROVED", approvalRequired: false, submittedAt: now, submittedById: ctx.userId, submittedByName: ctx.userName, approvedAt: now, approvedById: null, approvedByName: "automatisch (unter Freigabeschwelle)", rejectionComment: null, version: { increment: 1 } },
    });
    if (u.count === 0) throw new ConflictError("Die Bestellung wurde zwischenzeitlich übermittelt. Bitte neu laden.");
    await audit(tx, ctx, id, "SUBMIT", { value, threshold: settings.approvalThreshold, approvalRequired });
  });
  return getOrder(ctx, id, clock);
}

/** Freigabe oder Ablehnung durch eine zweite Person. Ablehnung führt zurück in den Entwurf. */
export async function decideOrder(ctx: InventoryContext, id: string, input: unknown, clock: Clock = {}): Promise<OrderView> {
  requirePermission(ctx, "purchase.approve");
  const now = clock.now ?? new Date();
  const v = parse(orderDecisionSchema, input);
  const o = await loadRow(ctx.organizationId, id);
  if (o.status !== "PENDING_APPROVAL") throw new ConflictError("Über diese Bestellung wurde bereits entschieden.", { status: o.status });
  if (o.submittedById === ctx.userId) throw new ForbiddenError("Vier-Augen-Prinzip: Eine selbst übermittelte Bestellung kann nicht selbst freigegeben oder abgelehnt werden.");
  await db.$transaction(async (tx) => {
    const u = await tx.purchaseOrder.updateMany({
      where: { id, status: "PENDING_APPROVAL" },
      data:
        v.decision === "APPROVE"
          ? { status: "APPROVED", approvedAt: now, approvedById: ctx.userId, approvedByName: ctx.userName, version: { increment: 1 } }
          : { status: "DRAFT", rejectionComment: v.comment, submittedAt: null, submittedById: null, submittedByName: null, approvalRequired: false, version: { increment: 1 } },
    });
    if (u.count === 0) throw new ConflictError("Über diese Bestellung wurde bereits entschieden.");
    await audit(tx, ctx, id, v.decision === "APPROVE" ? "APPROVE" : "REJECT", { comment: v.comment });
  });
  return getOrder(ctx, id, clock);
}

/** Holt eine wartende Bestellung zur Bearbeitung zurück in den Entwurf (z. B. um Mengen zu ändern). */
export async function reopenOrder(ctx: InventoryContext, id: string, clock: Clock = {}): Promise<OrderView> {
  requirePermission(ctx, "purchase.order");
  const o = await loadRow(ctx.organizationId, id);
  if (o.status !== "PENDING_APPROVAL") throw new ConflictError("Nur Bestellungen, die auf Freigabe warten, können zurückgeholt werden.");
  await db.$transaction(async (tx) => {
    const u = await tx.purchaseOrder.updateMany({ where: { id, status: "PENDING_APPROVAL" }, data: { status: "DRAFT", submittedAt: null, submittedById: null, submittedByName: null, approvalRequired: false, version: { increment: 1 } } });
    if (u.count === 0) throw new ConflictError("Über diese Bestellung wurde zwischenzeitlich entschieden. Bitte neu laden.");
    await audit(tx, ctx, id, "REOPEN");
  });
  return getOrder(ctx, id, clock);
}

/** Bestellung als an den Lieferanten übermittelt kennzeichnen (nach Versand des Bestellscheins). */
export async function markOrdered(ctx: InventoryContext, id: string, clock: Clock = {}): Promise<OrderView> {
  requirePermission(ctx, "purchase.order");
  const now = clock.now ?? new Date();
  const o = await loadRow(ctx.organizationId, id);
  if (o.status === "ORDERED") return toView(o, now);
  if (o.status !== "APPROVED") throw new ConflictError(o.status === "PENDING_APPROVAL" ? "Die Bestellung muss erst freigegeben werden." : `Die Bestellung ist im Status „${ORDER_STATUS_LABELS[o.status]}“.`, { status: o.status });
  await db.$transaction(async (tx) => {
    const u = await tx.purchaseOrder.updateMany({ where: { id, status: "APPROVED" }, data: { status: "ORDERED", orderedAt: now, orderedByName: ctx.userName, version: { increment: 1 } } });
    if (u.count === 0) throw new ConflictError("Die Bestellung wurde zwischenzeitlich geändert. Bitte neu laden.");
    await audit(tx, ctx, id, "ORDERED");
  });
  return getOrder(ctx, id, clock);
}

/** Auftragsbestätigung des Lieferanten erfassen (Nummer und bestätigter Liefertermin). */
export async function confirmOrder(ctx: InventoryContext, id: string, input: unknown, clock: Clock = {}): Promise<OrderView> {
  requirePermission(ctx, "purchase.order");
  const v = parse(orderConfirmSchema, input);
  const o = await loadRow(ctx.organizationId, id);
  if (!["ORDERED", "PARTIALLY_RECEIVED"].includes(o.status)) throw new ConflictError("Eine Auftragsbestätigung kann nur zu einer übermittelten, offenen Bestellung erfasst werden.", { status: o.status });
  await db.$transaction(async (tx) => {
    await tx.purchaseOrder.update({ where: { id }, data: { confirmationNumber: v.confirmationNumber, confirmedDeliveryDate: toDate(v.confirmedDeliveryDate), version: { increment: 1 } } });
    await audit(tx, ctx, id, "CONFIRM", { confirmationNumber: { old: o.confirmationNumber, new: v.confirmationNumber }, confirmedDeliveryDate: { old: dateOnly(o.confirmedDeliveryDate), new: v.confirmedDeliveryDate } });
  });
  return getOrder(ctx, id, clock);
}

/**
 * Storniert eine Bestellung ohne Lieferung bzw. schließt eine teilweise gelieferte Bestellung ab
 * (Rückstand storniert). Die offene Menge zählt danach nicht mehr als Zulauf.
 */
export async function cancelOrder(ctx: InventoryContext, id: string, input: unknown, clock: Clock = {}): Promise<OrderView> {
  requirePermission(ctx, "purchase.order");
  const now = clock.now ?? new Date();
  const v = parse(orderCloseSchema, input);
  const o = await loadRow(ctx.organizationId, id);
  if (["RECEIVED", "CLOSED", "CANCELLED"].includes(o.status)) throw new ConflictError(`Die Bestellung ist bereits abgeschlossen (${ORDER_STATUS_LABELS[o.status]}).`, { status: o.status });
  if (o.goodsReceipts.some((r) => r.status === "DRAFT")) {
    throw new ConflictError("Zu dieser Bestellung ist noch ein Wareneingang in Erfassung. Bitte zuerst buchen oder verwerfen.", { reason: "OPEN_RECEIPT" });
  }
  const anyReceived = o.items.some((i) => i.receivedQuantity.gt(0));
  const target: PurchaseOrderStatus = anyReceived ? "CLOSED" : "CANCELLED";
  await db.$transaction(async (tx) => {
    const u = await tx.purchaseOrder.updateMany({ where: { id, status: o.status }, data: { status: target, closedAt: now, closedByName: ctx.userName, closeReason: v.reason, version: { increment: 1 } } });
    if (u.count === 0) throw new ConflictError("Die Bestellung wurde zwischenzeitlich geändert. Bitte neu laden.");
    await audit(tx, ctx, id, target === "CLOSED" ? "CLOSE" : "CANCEL", { reason: v.reason, from: o.status });
  });
  return getOrder(ctx, id, clock);
}

// ─────────────────────────────────────────────────────────────
// Zulauf (offene Bestellmengen) und Anbindung Wareneingang
// ─────────────────────────────────────────────────────────────

export type IncomingInfo = { quantity: string; nextDate: string | null; orders: { id: string; number: string; status: PurchaseOrderStatus; open: string; dueDate: string | null }[] };

/** Offene Bestellmengen je Artikel aus freigegebenen und übermittelten Bestellungen */
export async function incomingByProduct(organizationId: string, productIds?: string[], opts: { excludeCustomerOrders?: boolean } = {}): Promise<Map<string, IncomingInfo>> {
  const rows = await db.purchaseOrderItem.findMany({
    where: { order: { organizationId, status: { in: [...INCOMING_STATUSES] }, ...(opts.excludeCustomerOrders ? { customerOrderId: null } : {}) }, ...(productIds ? { productId: { in: productIds } } : {}) },
    include: { order: true },
    orderBy: { order: { createdAt: "asc" } },
  });
  const map = new Map<string, IncomingInfo>();
  for (const r of rows) {
    const open = openQuantity(r.quantity.toFixed(3), r.receivedQuantity.toFixed(3));
    if (Number(open) <= 0) continue;
    const due = dueDateOf(r.order);
    const e = map.get(r.productId) ?? { quantity: "0.000", nextDate: null, orders: [] };
    e.quantity = new Decimal(e.quantity).plus(open).toFixed(3);
    if (due && (!e.nextDate || due < e.nextDate)) e.nextDate = due;
    e.orders.push({ id: r.order.id, number: r.order.number, status: r.order.status, open, dueDate: due });
    map.set(r.productId, e);
  }
  return map;
}

/** Bestellungen eines Lieferanten, gegen die ein Wareneingang erfasst werden kann */
export async function receivableOrders(organizationId: string, supplierId?: string) {
  const rows = await db.purchaseOrder.findMany({
    where: { organizationId, status: { in: ["ORDERED", "PARTIALLY_RECEIVED"] }, ...(supplierId ? { supplierId } : {}) },
    include: { supplier: true },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((o) => ({ id: o.id, number: o.number, supplierId: o.supplierId, label: `${o.number} · ${o.supplier.name}${o.confirmationNumber ? ` (AB ${o.confirmationNumber})` : ""}`, deliveryLocationId: o.deliveryLocationId }));
}

/** Liest eine Bestellung für die Wareneingangserfassung (prüft Lieferant und Status). */
export async function orderForReceipt(tx: Tx, organizationId: string, orderId: string, supplierId: string) {
  const o = await tx.purchaseOrder.findFirst({ where: { id: orderId, organizationId }, include: { items: { include: { product: true }, orderBy: { lineNo: "asc" } } } });
  const fail = (msg: string) => new ValidationError(msg, { purchaseOrderId: [msg] });
  if (!o) throw fail("Bestellung nicht gefunden.");
  if (o.supplierId !== supplierId) throw fail("Die Bestellung gehört zu einem anderen Lieferanten.");
  if (o.status !== "ORDERED" && o.status !== "PARTIALLY_RECEIVED") {
    throw fail(`Gegen eine Bestellung im Status „${ORDER_STATUS_LABELS[o.status]}“ kann keine Ware eingehen.`);
  }
  return o;
}

/** Status aus gelieferten Mengen: nichts → bestellt, teilweise → teilweise geliefert, alles → vollständig geliefert */
export function receivedStatus(items: { quantity: Decimal.Value; receivedQuantity: Decimal.Value }[]): "ORDERED" | "PARTIALLY_RECEIVED" | "RECEIVED" {
  const any = items.some((i) => new Decimal(i.receivedQuantity).gt(0));
  const all = items.length > 0 && items.every((i) => new Decimal(i.receivedQuantity).gte(i.quantity));
  return all ? "RECEIVED" : any ? "PARTIALLY_RECEIVED" : "ORDERED";
}

/**
 * Schreibt die gelieferten Mengen eines Wareneingangs in die Bestellung fort (sign = 1 beim Buchen,
 * −1 beim Storno) und passt den Status an. Läuft in der Transaktion des Wareneingangs; die
 * Bestellung wird dabei gesperrt (gleichzeitige Wareneingänge zur selben Bestellung warten).
 */
export async function applyReceiptToOrderTx(tx: Tx, input: { organizationId: string; orderId: string; receiptNumber: string; lines: { purchaseOrderItemId: string; quantity: string }[]; sign: 1 | -1; actor: { userId: string; userName: string } }) {
  await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${input.orderId}::uuid FOR UPDATE`;
  for (const l of input.lines) {
    const delta = new Decimal(l.quantity).mul(input.sign).toFixed(3);
    await tx.$executeRaw`UPDATE purchase_order_items SET received_quantity = GREATEST(received_quantity + ${delta}::numeric, 0), updated_at = now() WHERE id = ${l.purchaseOrderItemId}::uuid AND order_id = ${input.orderId}::uuid`;
  }
  const o = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: input.orderId }, include: { items: true } });
  let status = o.status;
  if (["ORDERED", "PARTIALLY_RECEIVED", "RECEIVED"].includes(o.status)) {
    status = receivedStatus(o.items.map((i) => ({ quantity: i.quantity.toString(), receivedQuantity: i.receivedQuantity.toString() })));
    if (status !== o.status) await tx.purchaseOrder.update({ where: { id: o.id }, data: { status, version: { increment: 1 } } });
  }
  await tx.auditLog.create({
    data: {
      organizationId: input.organizationId,
      entityType: "PurchaseOrder",
      entityId: o.id,
      action: input.sign === 1 ? "RECEIPT_POSTED" : "RECEIPT_REVERSED",
      changes: { receipt: input.receiptNumber, lines: input.lines.length, status: { old: o.status, new: status } } as Prisma.InputJsonValue,
      userId: input.actor.userId,
      userName: input.actor.userName,
    },
  });
  return status;
}
