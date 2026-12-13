import { randomUUID } from "node:crypto";
import Decimal from "decimal.js";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { ConflictError, InsufficientStockError, NotFoundError, ValidationError } from "@/server/errors";
import { actorOf, isUuid, parse, type Clock, type InventoryContext } from "@/modules/inventory/context";
import { postStockTx, TX_OPTIONS, type Actor, type StockIssue } from "@/modules/inventory/ledger";
import { nextDocumentNumber } from "@/modules/inventory/numbers";
import { suggestionText } from "@/modules/products/relations";
import { checkQuantity } from "@/modules/inventory/quantity";
import { loadInventorySettings } from "@/modules/inventory/settings";
import { loadPriceLists, resolvePrices } from "@/modules/pricing/data";
import { addItemTx, berlinDay, createOrderTx, loadPurchaseProduct } from "@/modules/purchasing/orders";
import { allocate, allReserved, consumeReservations, fulfillmentStatus, lineGross, openQuantity, orderTotals, salesLineHints, shortfall, toProcure, type OrderTotals, type SalesLineHint } from "./calc";
import { ACTIVE_STATUSES, DONE_STATUSES, EDITABLE_STATUSES, FULFILLMENT_LABELS, SALES_STATUS_LABELS } from "./labels";
import {
  salesCloseSchema,
  salesHandoverSchema,
  salesItemCreateSchema,
  salesItemUpdateSchema,
  salesListQuerySchema,
  salesOrderCreateSchema,
  salesOrderUpdateSchema,
  salesProcureSchema,
  type CustomerOrderStatus,
} from "./schema";

/**
 * Angebote und Kundenaufträge (Order Management).
 *
 * Ablauf: Angebot oder Auftrag in Erfassung → bestätigt (freier Bestand des Marktes wird reserviert)
 * → fehlende Ware für den Kunden beim Lieferanten bestellen (Bestellung mit Kundenbezug) → der
 * Wareneingang reserviert automatisch für den Auftrag → abhol- bzw. lieferbereit → Ausgabe (auch in
 * Teilen) → vollständig ausgegeben. Storno löst Reservierungen auf; nach einer Teilausgabe wird der
 * Rest storniert und der Auftrag abgeschlossen.
 *
 * Reservierungen und Ausgaben sind Buchungen im unveränderlichen Bestandsbuch (Quelle „CustomerOrder“).
 * Statuswechsel und Positionsänderungen sichern zusätzlich Datenbank-Trigger ab (Migration customer_orders).
 */

type Tx = Prisma.TransactionClient;
type Client = Tx | typeof db;
const OPEN_PO_STATUSES = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "ORDERED", "PARTIALLY_RECEIVED"] as const;
const NOT_SALEABLE = ["BLOCKED", "DELISTED"];

const isEditable = (s: CustomerOrderStatus) => (EDITABLE_STATUSES as readonly string[]).includes(s);
const isActive = (s: CustomerOrderStatus) => (ACTIVE_STATUSES as readonly string[]).includes(s);
const dateOnly = (v: Date | null) => v?.toISOString().slice(0, 10) ?? null;
const toDate = (s: string | null) => (s ? new Date(`${s}T00:00:00.000Z`) : null);
const fmtQty = (v: Decimal.Value) => Number(new Decimal(v).toFixed(3)).toLocaleString("de-DE", { maximumFractionDigits: 3 });

// ─────────────────────────────────────────────────────────────
// Laden und Ansicht
// ─────────────────────────────────────────────────────────────

const orderInclude = {
  customer: true,
  store: true,
  items: {
    orderBy: { lineNo: "asc" },
    include: {
      product: { include: { baseUnit: true } },
      reservations: { where: { status: "ACTIVE" }, include: { location: true }, orderBy: { createdAt: "asc" } },
    },
  },
  purchaseOrders: { orderBy: { createdAt: "asc" }, include: { supplier: true, items: true } },
} satisfies Prisma.CustomerOrderInclude;
type OrderRow = Prisma.CustomerOrderGetPayload<{ include: typeof orderInclude }>;

export type SalesItemView = {
  id: string;
  lineNo: number;
  productId: string;
  articleNumber: string;
  name: string;
  productStatus: string;
  unit: string;
  decimals: number;
  defaultLocation: string | null;
  quantity: string;
  unitPrice: string;
  listPrice: string | null;
  discountPercent: string;
  taxRatePercent: string;
  gross: string;
  delivered: string;
  open: string;
  reserved: string;
  shortfall: string;
  onOrder: string;
  toProcure: string;
  /** Freier Bestand des Marktes (alle aktiven Lagerplätze) */
  free: string;
  reservations: { id: string; locationId: string; locationCode: string; quantity: string }[];
  note: string | null;
  hints: SalesLineHint[];
};

export type SalesOrderView = {
  id: string;
  number: string;
  status: CustomerOrderStatus;
  isQuote: boolean;
  customer: { id: string; customerNumber: string; name: string; type: string; contactPerson: string | null; phone: string | null; email: string | null; addressLines: string[]; isActive: boolean; vatId: string | null };
  store: { id: string; code: string; name: string; addressLines: string[] };
  fulfillment: "PICKUP" | "DELIVERY";
  requestedDate: string | null;
  quoteValidUntil: string | null;
  quoteExpired: boolean;
  overdue: boolean;
  deliveryAddress: string | null;
  customerReference: string | null;
  note: string | null;
  internalNote: string | null;
  version: number;
  createdByName: string;
  createdAt: string;
  confirmedAt: string | null;
  confirmedByName: string | null;
  readyAt: string | null;
  completedAt: string | null;
  closedAt: string | null;
  closedByName: string | null;
  closeReason: string | null;
  items: SalesItemView[];
  totals: OrderTotals;
  allReserved: boolean;
  toProcureLines: number;
  warnings: { code: string; message: string }[];
  purchaseOrders: { id: string; number: string; status: string; supplierName: string; open: boolean; lines: { productId: string; quantity: string; received: string }[] }[];
  handovers: { postingId: string; postedAt: string; byName: string; note: string | null; lines: { articleNumber: string; name: string; quantity: string; unit: string }[] }[];
  history: { id: string; action: string; changes: Record<string, unknown>; userName: string | null; createdAt: string }[];
};

async function loadRow(organizationId: string, id: string, client: Client = db): Promise<OrderRow> {
  if (!isUuid(id)) throw new NotFoundError("Auftrag nicht gefunden.");
  const o = await client.customerOrder.findFirst({ where: { id, organizationId }, include: orderInclude });
  if (!o) throw new NotFoundError("Auftrag nicht gefunden.");
  return o;
}

/** Freier Bestand je Artikel und Lagerplatz in einem Markt (nur aktive Lagerplätze) */
async function freeStock(client: Client, organizationId: string, storeId: string, productIds: string[], opts: { lock?: boolean } = {}) {
  const map = new Map<string, { total: Decimal; balances: { locationId: string; free: string }[] }>();
  if (!productIds.length) return map;
  const rows = await client.$queryRaw<{ product_id: string; location_id: string; quantity: Prisma.Decimal }[]>`
    SELECT b.product_id::text AS product_id, b.location_id::text AS location_id, b.quantity
    FROM stock_balances b
    JOIN warehouse_locations l ON l.id = b.location_id
    JOIN warehouses w ON w.id = l.warehouse_id
    WHERE b.organization_id = ${organizationId}::uuid AND b.bucket = 'UNRESTRICTED' AND w.store_id = ${storeId}::uuid
      AND l.is_active AND w.is_active AND b.product_id IN (${Prisma.join(productIds.map((p) => Prisma.sql`${p}::uuid`))})
    ORDER BY b.product_id, b.location_id, b.bucket
    ${opts.lock ? Prisma.sql`FOR UPDATE OF b` : Prisma.empty}`;
  for (const r of rows) {
    const e = map.get(r.product_id) ?? { total: new Decimal(0), balances: [] };
    const q = new Decimal(r.quantity.toString());
    if (q.gt(0)) e.total = e.total.plus(q);
    e.balances.push({ locationId: r.location_id, free: q.toFixed(3) });
    map.set(r.product_id, e);
  }
  return map;
}

/** Für den Auftrag bestellte, noch offene Menge je Artikel (Bestellungen mit Kundenbezug) */
function onOrderByProduct(o: Pick<OrderRow, "purchaseOrders">) {
  const map = new Map<string, Decimal>();
  for (const po of o.purchaseOrders) {
    if (!(OPEN_PO_STATUSES as readonly string[]).includes(po.status)) continue;
    for (const i of po.items) {
      const open = Decimal.max(new Decimal(i.quantity.toString()).minus(i.receivedQuantity.toString()), 0);
      map.set(i.productId, (map.get(i.productId) ?? new Decimal(0)).plus(open));
    }
  }
  return map;
}

const reservedOf = (i: OrderRow["items"][number]) => i.reservations.reduce((s, r) => s.plus(r.quantity.toString()), new Decimal(0)).toFixed(3);

const address = (a: { street: string | null; postalCode: string | null; city: string | null; country?: string }) =>
  [a.street, [a.postalCode, a.city].filter(Boolean).join(" "), a.country && a.country !== "DE" ? a.country : null].filter((x): x is string => Boolean(x && x.trim()));

async function toView(o: OrderRow, now: Date): Promise<SalesOrderView> {
  const free = await freeStock(db, o.organizationId, o.storeId, o.items.map((i) => i.productId));
  const onOrder = onOrderByProduct(o);
  const items: SalesItemView[] = o.items.map((i) => {
    const quantity = i.quantity.toFixed(3);
    const delivered = i.deliveredQuantity.toFixed(3);
    const reserved = reservedOf(i);
    const sf = shortfall(quantity, delivered, reserved);
    const ordered = (onOrder.get(i.productId) ?? new Decimal(0)).toFixed(3);
    const freeQty = (free.get(i.productId)?.total ?? new Decimal(0)).toFixed(3);
    const unitPrice = i.unitPrice.toFixed(4);
    const discountPercent = i.discountPercent.toFixed(2);
    const listPrice = i.listPrice?.toFixed(4) ?? null;
    return {
      id: i.id,
      lineNo: i.lineNo,
      productId: i.productId,
      articleNumber: i.product.articleNumber,
      name: i.product.name,
      productStatus: i.product.status,
      unit: i.product.baseUnit.code,
      decimals: i.product.baseUnit.decimals,
      defaultLocation: i.product.defaultLocation,
      quantity,
      unitPrice,
      listPrice,
      discountPercent,
      taxRatePercent: i.taxRatePercent.toFixed(2),
      gross: lineGross(quantity, unitPrice, discountPercent),
      delivered,
      open: openQuantity(quantity, delivered),
      reserved,
      shortfall: sf,
      onOrder: ordered,
      toProcure: toProcure(sf, ordered),
      free: freeQty,
      reservations: i.reservations.map((r) => ({ id: r.id, locationId: r.locationId, locationCode: r.location.code, quantity: r.quantity.toFixed(3) })),
      note: i.note,
      hints: isEditable(o.status) ? salesLineHints({ unitPrice, discountPercent, listPrice, productStatus: i.product.status, free: freeQty, quantity }) : [],
    };
  });
  const today = berlinDay(now);
  const requested = dateOnly(o.requestedDate);
  const validUntil = dateOnly(o.quoteValidUntil);
  const fl = items.map((i) => ({ quantity: i.quantity, delivered: i.delivered, reserved: i.reserved }));
  const warnings: SalesOrderView["warnings"] = [];
  const quoteExpired = o.status === "QUOTE" && validUntil !== null && validUntil < today;
  if (quoteExpired) warnings.push({ code: "QUOTE_EXPIRED", message: `Das Angebot war nur bis ${new Date(`${validUntil}T12:00:00Z`).toLocaleDateString("de-DE")} gültig. Preise vor der Annahme prüfen.` });
  if (!o.customer.isActive) warnings.push({ code: "CUSTOMER_INACTIVE", message: "Der Kunde ist deaktiviert." });
  if (isEditable(o.status) && items.some((i) => NOT_SALEABLE.includes(i.productStatus))) warnings.push({ code: "NOT_SALEABLE", message: "Gesperrte oder ausgelistete Artikel müssen vor der Bestätigung entfernt werden." });
  const openPos = o.purchaseOrders.filter((p) => (OPEN_PO_STATUSES as readonly string[]).includes(p.status));
  if ((DONE_STATUSES as readonly string[]).includes(o.status) || o.status === "DRAFT") {
    if (openPos.length) warnings.push({ code: "OPEN_PURCHASE_ORDERS", message: `Für diesen Auftrag ist noch beim Lieferanten bestellt: ${openPos.map((p) => p.number).join(", ")}. Bitte im Einkauf prüfen, ob die Bestellung storniert werden soll.` });
  }
  if (o.fulfillment === "DELIVERY" && !o.deliveryAddress && address(o.customer).length === 0) warnings.push({ code: "NO_DELIVERY_ADDRESS", message: "Für die Lieferung fehlt eine Anschrift." });

  const [history, handovers] = await Promise.all([
    db.auditLog.findMany({ where: { organizationId: o.organizationId, entityType: "CustomerOrder", entityId: o.id }, orderBy: { createdAt: "desc" }, take: 100 }),
    db.stockPosting.findMany({
      where: { organizationId: o.organizationId, sourceType: "CustomerOrder", sourceId: o.id, type: "SALE" },
      include: { movements: { include: { product: { include: { baseUnit: true } } }, orderBy: { lineNo: "asc" } } },
      orderBy: { postedAt: "desc" },
    }),
  ]);
  return {
    id: o.id,
    number: o.number,
    status: o.status,
    isQuote: o.status === "QUOTE" || (o.status === "CANCELLED" && o.confirmedAt === null && history.some((h) => h.action === "CREATE" && (h.changes as { kind?: string }).kind === "QUOTE")),
    customer: { id: o.customer.id, customerNumber: o.customer.customerNumber, name: o.customer.name, type: o.customer.type, contactPerson: o.customer.contactPerson, phone: o.customer.phone, email: o.customer.email, addressLines: address(o.customer), isActive: o.customer.isActive, vatId: o.customer.vatId },
    store: { id: o.store.id, code: o.store.code, name: o.store.name, addressLines: address(o.store) },
    fulfillment: o.fulfillment,
    requestedDate: requested,
    quoteValidUntil: validUntil,
    quoteExpired,
    overdue: (isActive(o.status) || o.status === "DRAFT") && requested !== null && requested < today,
    deliveryAddress: o.deliveryAddress,
    customerReference: o.customerReference,
    note: o.note,
    internalNote: o.internalNote,
    version: o.version,
    createdByName: o.createdByName,
    createdAt: o.createdAt.toISOString(),
    confirmedAt: o.confirmedAt?.toISOString() ?? null,
    confirmedByName: o.confirmedByName,
    readyAt: o.readyAt?.toISOString() ?? null,
    completedAt: o.completedAt?.toISOString() ?? null,
    closedAt: o.closedAt?.toISOString() ?? null,
    closedByName: o.closedByName,
    closeReason: o.closeReason,
    items,
    totals: orderTotals(items.map((i) => ({ quantity: i.quantity, unitPrice: i.unitPrice, discountPercent: i.discountPercent, taxRatePercent: i.taxRatePercent }))),
    allReserved: isActive(o.status) && allReserved(fl),
    toProcureLines: isActive(o.status) ? items.filter((i) => Number(i.toProcure) > 0).length : 0,
    warnings,
    purchaseOrders: ctxSafePurchaseOrders(o),
    handovers: handovers.map((p) => ({
      postingId: p.id,
      postedAt: p.postedAt.toISOString(),
      byName: p.createdByName,
      note: p.note,
      lines: p.movements.map((m) => ({ articleNumber: m.product.articleNumber, name: m.product.name, quantity: new Decimal(m.quantity.toString()).neg().toFixed(3), unit: m.product.baseUnit.code })),
    })),
    history: history.map((h) => ({ id: h.id, action: h.action, changes: h.changes as Record<string, unknown>, userName: h.userName, createdAt: h.createdAt.toISOString() })),
  };
}

function ctxSafePurchaseOrders(o: OrderRow): SalesOrderView["purchaseOrders"] {
  return o.purchaseOrders.map((p) => ({
    id: p.id,
    number: p.number,
    status: p.status,
    supplierName: p.supplier.name,
    open: (OPEN_PO_STATUSES as readonly string[]).includes(p.status),
    lines: p.items.map((i) => ({ productId: i.productId, quantity: i.quantity.toFixed(3), received: i.receivedQuantity.toFixed(3) })),
  }));
}

export async function getSalesOrder(ctx: InventoryContext, id: string, clock: Clock = {}): Promise<SalesOrderView> {
  requirePermission(ctx, "order.read");
  return toView(await loadRow(ctx.organizationId, id), clock.now ?? new Date());
}

const audit = (tx: Tx, organizationId: string, actor: Actor, id: string, action: string, changes: Record<string, unknown> = {}) =>
  tx.auditLog.create({ data: { organizationId, entityType: "CustomerOrder", entityId: id, action, changes: changes as Prisma.InputJsonValue, userId: actor.userId, userName: actor.userName } });

/** Sperrt den Auftrag für die Dauer der Transaktion (gleichzeitige Änderungen warten). */
async function lockOrder(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM customer_orders WHERE id = ${id}::uuid FOR UPDATE`;
}

// ─────────────────────────────────────────────────────────────
// Übersicht
// ─────────────────────────────────────────────────────────────

export type SalesOrderSummary = {
  id: string;
  number: string;
  status: CustomerOrderStatus;
  customerId: string;
  customerLabel: string;
  customerReference: string | null;
  fulfillment: "PICKUP" | "DELIVERY";
  lines: number;
  gross: string;
  requestedDate: string | null;
  overdue: boolean;
  allReserved: boolean;
  toProcureLines: number;
  createdAt: string;
  createdByName: string;
};

export async function listSalesOrders(ctx: InventoryContext, rawQuery: unknown = {}, clock: Clock = {}): Promise<{ items: SalesOrderSummary[]; counts: Record<string, number> }> {
  requirePermission(ctx, "order.read");
  const q = parse(salesListQuerySchema, rawQuery);
  const now = clock.now ?? new Date();
  const today = berlinDay(now);
  const term = q.q;
  const rows = await db.customerOrder.findMany({
    where: {
      organizationId: ctx.organizationId,
      ...(q.customerId ? { customerId: q.customerId } : {}),
      ...(term
        ? { OR: [{ number: { contains: term, mode: "insensitive" } }, { customerReference: { contains: term, mode: "insensitive" } }, { customer: { name: { contains: term, mode: "insensitive" } } }, { customer: { customerNumber: { contains: term, mode: "insensitive" } } }] }
        : {}),
    },
    include: {
      customer: true,
      items: { include: { reservations: { where: { status: "ACTIVE" }, select: { quantity: true } } } },
      purchaseOrders: { where: { status: { in: [...OPEN_PO_STATUSES] } }, include: { items: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 1000,
  });
  const summaries: SalesOrderSummary[] = rows.map((o) => {
    const onOrder = onOrderByProduct(o as unknown as Pick<OrderRow, "purchaseOrders">);
    const lines = o.items.map((i) => {
      const reserved = i.reservations.reduce((s, r) => s.plus(r.quantity.toString()), new Decimal(0)).toFixed(3);
      const quantity = i.quantity.toFixed(3);
      const delivered = i.deliveredQuantity.toFixed(3);
      return { quantity, delivered, reserved, toProcure: toProcure(shortfall(quantity, delivered, reserved), (onOrder.get(i.productId) ?? new Decimal(0)).toFixed(3)) };
    });
    const requested = dateOnly(o.requestedDate);
    const active = isActive(o.status);
    return {
      id: o.id,
      number: o.number,
      status: o.status,
      customerId: o.customerId,
      customerLabel: `${o.customer.customerNumber} ${o.customer.name}`,
      customerReference: o.customerReference,
      fulfillment: o.fulfillment,
      lines: o.items.length,
      gross: orderTotals(o.items.map((i) => ({ quantity: i.quantity.toFixed(3), unitPrice: i.unitPrice.toFixed(4), discountPercent: i.discountPercent.toFixed(2), taxRatePercent: i.taxRatePercent.toFixed(2) }))).gross,
      requestedDate: requested,
      overdue: (active || o.status === "DRAFT") && requested !== null && requested < today,
      allReserved: active && allReserved(lines),
      toProcureLines: active ? lines.filter((l) => Number(l.toProcure) > 0).length : 0,
      createdAt: o.createdAt.toISOString(),
      createdByName: o.createdByName,
    };
  });
  const matches = (key: string, s: SalesOrderSummary): boolean => {
    switch (key) {
      case "OPEN":
        return s.status === "DRAFT" || isActive(s.status);
      case "QUOTE":
        return s.status === "QUOTE";
      case "DRAFT":
        return s.status === "DRAFT";
      case "TO_PROCURE":
        return s.toProcureLines > 0;
      case "READY":
        return s.allReserved;
      case "OVERDUE":
        return s.overdue;
      case "DONE":
        return (DONE_STATUSES as readonly string[]).includes(s.status);
      default:
        return true;
    }
  };
  const keys = ["OPEN", "QUOTE", "DRAFT", "TO_PROCURE", "READY", "OVERDUE", "DONE", "ALL"];
  const counts = Object.fromEntries(keys.map((k) => [k, summaries.filter((s) => matches(k, s)).length]));
  return { items: summaries.filter((s) => matches(q.status, s)).slice(0, 200), counts };
}

// ─────────────────────────────────────────────────────────────
// Anlegen und Bearbeiten (Angebot und Erfassung)
// ─────────────────────────────────────────────────────────────

async function assertCustomer(organizationId: string, customerId: string) {
  const c = await db.customer.findFirst({ where: { id: customerId, organizationId } });
  if (!c || !c.isActive) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { customerId: ["Kunde existiert nicht oder ist deaktiviert."] });
  return c;
}

async function resolveStore(organizationId: string, storeId: string | null) {
  const s = storeId
    ? await db.store.findFirst({ where: { id: storeId, organizationId, isActive: true } })
    : await db.store.findFirst({ where: { organizationId, isActive: true }, orderBy: { code: "asc" } });
  if (!s) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { storeId: [storeId ? "Markt existiert nicht oder ist deaktiviert." : "Es ist kein aktiver Markt angelegt."] });
  return s;
}

export async function createSalesOrder(ctx: InventoryContext, input: unknown, clock: Clock = {}): Promise<SalesOrderView> {
  requirePermission(ctx, "order.manage");
  const now = clock.now ?? new Date();
  const v = parse(salesOrderCreateSchema, input);
  await assertCustomer(ctx.organizationId, v.customerId);
  const store = await resolveStore(ctx.organizationId, v.storeId);
  const id = await db.$transaction(async (tx) => {
    const number = await nextDocumentNumber(tx, ctx.organizationId, "KA", now);
    const o = await tx.customerOrder.create({
      data: {
        organizationId: ctx.organizationId,
        number,
        customerId: v.customerId,
        storeId: store.id,
        status: v.kind === "QUOTE" ? "QUOTE" : "DRAFT",
        fulfillment: v.fulfillment,
        requestedDate: toDate(v.requestedDate),
        quoteValidUntil: v.kind === "QUOTE" ? toDate(v.quoteValidUntil ?? berlinDay(new Date(now.getTime() + 14 * 86_400_000))) : null,
        deliveryAddress: v.deliveryAddress,
        customerReference: v.customerReference,
        note: v.note,
        internalNote: v.internalNote,
        createdById: ctx.userId,
        createdByName: ctx.userName,
        createdAt: now,
      },
    });
    await audit(tx, ctx.organizationId, actorOf(ctx), o.id, "CREATE", { number, kind: v.kind, customerId: v.customerId, storeId: store.id });
    return o.id;
  });
  return getSalesOrder(ctx, id, clock);
}

async function loadEditable(ctx: InventoryContext, id: string) {
  const o = await loadRow(ctx.organizationId, id);
  if (!isEditable(o.status)) throw new ConflictError(`Der Auftrag ist im Status „${SALES_STATUS_LABELS[o.status]}“ und kann nicht mehr bearbeitet werden. Bitte zur Bearbeitung öffnen.`, { reason: "NOT_EDITABLE", status: o.status });
  return o;
}

/** Erhöht die Version eines Angebots/Auftrags in Erfassung (schützt vor gleichzeitiger Bestätigung). */
async function touchEditable(tx: Tx, id: string) {
  const u = await tx.customerOrder.updateMany({ where: { id, status: { in: [...EDITABLE_STATUSES] } }, data: { version: { increment: 1 } } });
  if (u.count === 0) throw new ConflictError("Der Auftrag wurde zwischenzeitlich bestätigt oder storniert. Bitte neu laden.");
}

export async function updateSalesOrder(ctx: InventoryContext, id: string, input: unknown, clock: Clock = {}): Promise<SalesOrderView> {
  requirePermission(ctx, "order.manage");
  const v = parse(salesOrderUpdateSchema, input);
  const o = await loadEditable(ctx, id);
  if (v.customerId !== o.customerId) await assertCustomer(ctx.organizationId, v.customerId);
  await db.$transaction(async (tx) => {
    const u = await tx.customerOrder.updateMany({
      where: { id, version: v.version, status: { in: [...EDITABLE_STATUSES] } },
      data: {
        customerId: v.customerId,
        fulfillment: v.fulfillment,
        requestedDate: toDate(v.requestedDate),
        quoteValidUntil: o.status === "QUOTE" ? toDate(v.quoteValidUntil) : o.quoteValidUntil,
        deliveryAddress: v.deliveryAddress,
        customerReference: v.customerReference,
        note: v.note,
        internalNote: v.internalNote,
        version: { increment: 1 },
      },
    });
    if (u.count === 0) throw new ConflictError("Der Auftrag wurde zwischenzeitlich geändert. Bitte neu laden.", { reason: "STALE_VERSION" });
    const { version: _v, ...rest } = v;
    await audit(tx, ctx.organizationId, actorOf(ctx), id, "UPDATE", rest);
  });
  return getSalesOrder(ctx, id, clock);
}

/** Aktueller Bruttopreis je Basiseinheit im Markt des Auftrags (lokale Preisliste vor zentraler) */
async function currentPrices(organizationId: string, storeId: string, productIds: string[], at: Date) {
  const { central, lists } = await loadPriceLists(organizationId);
  const local = lists.find((l) => l.scope === "STORE" && l.storeId === storeId);
  const resolved = await resolvePrices(organizationId, productIds, at, { centralId: central.id, storeListId: local?.id ?? null });
  return new Map(productIds.map((id) => [id, resolved.get(id)?.effective?.grossPrice ?? null]));
}

export async function addSalesItem(ctx: InventoryContext, id: string, input: unknown, clock: Clock = {}): Promise<SalesOrderView> {
  requirePermission(ctx, "order.manage");
  const now = clock.now ?? new Date();
  const v = parse(salesItemCreateSchema, input);
  const o = await loadEditable(ctx, id);
  const p = await db.product.findFirst({ where: { id: v.productId, organizationId: ctx.organizationId }, include: { baseUnit: true, taxCode: true } });
  if (!p) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { productId: ["Artikel nicht gefunden."] });
  if (NOT_SALEABLE.includes(p.status) || p.status === "DRAFT") {
    throw new ValidationError(`Artikel ${p.articleNumber} ist ${p.status === "DRAFT" ? "noch in Anlage" : p.status === "BLOCKED" ? "gesperrt" : "ausgelistet"} und kann nicht verkauft werden.${await suggestionText(ctx.organizationId, p.id)}`, { productId: ["Artikel kann nicht verkauft werden."] });
  }
  if (!p.taxCode) throw new ValidationError(`Für Artikel ${p.articleNumber} ist kein Steuerschlüssel gepflegt. Bitte im Artikelstamm ergänzen.`, { productId: ["Steuerschlüssel fehlt."] });
  const qc = checkQuantity(v.quantity, { unitDecimals: p.baseUnit.decimals, unitLabel: p.baseUnit.name });
  if (!qc.ok) throw new ValidationError(qc.message, { quantity: [qc.message] });
  const listPrice = (await currentPrices(ctx.organizationId, o.storeId, [p.id], now)).get(p.id) ?? null;
  const unitPrice = v.unitPrice ?? listPrice;
  if (unitPrice === null) throw new ValidationError("Für diesen Artikel ist kein gültiger Verkaufspreis gepflegt. Bitte einen Preis angeben.", { unitPrice: ["Bitte einen Preis je Einheit angeben."] });
  const existing = o.items.find((i) => i.productId === p.id);
  if (existing) throw new ValidationError(`Artikel ${p.articleNumber} steht bereits in Position ${existing.lineNo}. Bitte dort die Menge ändern.`, { productId: [`Bereits in Position ${existing.lineNo}.`] });
  await db.$transaction(async (tx) => {
    await touchEditable(tx, id);
    const max = await tx.customerOrderItem.aggregate({ where: { orderId: id }, _max: { lineNo: true } });
    const item = await tx.customerOrderItem.create({
      data: { orderId: id, lineNo: (max._max.lineNo ?? 0) + 1, productId: p.id, quantity: v.quantity, unitPrice, listPrice, discountPercent: v.discountPercent, taxRatePercent: p.taxCode!.ratePercent, note: v.note },
    });
    await audit(tx, ctx.organizationId, actorOf(ctx), id, "ITEM_ADD", { lineNo: item.lineNo, productId: p.id, articleNumber: p.articleNumber, quantity: v.quantity, unitPrice: new Decimal(unitPrice).toFixed(4), discountPercent: v.discountPercent });
  });
  return getSalesOrder(ctx, id, clock);
}

export async function updateSalesItem(ctx: InventoryContext, id: string, itemId: string, input: unknown, clock: Clock = {}): Promise<SalesOrderView> {
  requirePermission(ctx, "order.manage");
  const v = parse(salesItemUpdateSchema, input);
  const o = await loadEditable(ctx, id);
  const item = o.items.find((i) => i.id === itemId);
  if (!item) throw new NotFoundError("Position nicht gefunden.");
  const qc = checkQuantity(v.quantity, { unitDecimals: item.product.baseUnit.decimals, unitLabel: item.product.baseUnit.name });
  if (!qc.ok) throw new ValidationError(qc.message, { quantity: [qc.message] });
  await db.$transaction(async (tx) => {
    await touchEditable(tx, id);
    await tx.customerOrderItem.update({ where: { id: itemId }, data: { quantity: v.quantity, unitPrice: v.unitPrice, discountPercent: v.discountPercent, note: v.note } });
    await audit(tx, ctx.organizationId, actorOf(ctx), id, "ITEM_UPDATE", {
      lineNo: item.lineNo,
      articleNumber: item.product.articleNumber,
      quantity: { old: item.quantity.toFixed(3), new: new Decimal(v.quantity).toFixed(3) },
      unitPrice: { old: item.unitPrice.toFixed(4), new: new Decimal(v.unitPrice).toFixed(4) },
      discountPercent: { old: item.discountPercent.toFixed(2), new: new Decimal(v.discountPercent).toFixed(2) },
    });
  });
  return getSalesOrder(ctx, id, clock);
}

export async function removeSalesItem(ctx: InventoryContext, id: string, itemId: string, clock: Clock = {}): Promise<SalesOrderView> {
  requirePermission(ctx, "order.manage");
  const o = await loadEditable(ctx, id);
  const item = o.items.find((i) => i.id === itemId);
  if (!item) throw new NotFoundError("Position nicht gefunden.");
  if (await db.stockReservation.count({ where: { customerOrderItemId: itemId } })) {
    throw new ConflictError("Für diese Position gab es bereits Reservierungen; sie bleibt zur Nachvollziehbarkeit erhalten. Bitte die Menge ändern.", { reason: "HAS_RESERVATIONS" });
  }
  await db.$transaction(async (tx) => {
    await touchEditable(tx, id);
    await tx.customerOrderItem.delete({ where: { id: itemId } });
    await audit(tx, ctx.organizationId, actorOf(ctx), id, "ITEM_REMOVE", { lineNo: item.lineNo, articleNumber: item.product.articleNumber, quantity: item.quantity.toFixed(3) });
  });
  return getSalesOrder(ctx, id, clock);
}

// ─────────────────────────────────────────────────────────────
// Reservierung (Kern, innerhalb einer Transaktion)
// ─────────────────────────────────────────────────────────────

type ReserveNeed = { itemId: string; productId: string; quantity: Decimal; preferredLocationId?: string | null; locationIds?: string[] };

/**
 * Reserviert für Auftragspositionen aus dem freien Bestand des Marktes: eine Ledger-Buchung
 * (frei → reserviert) und je Lagerplatz eine Reservierung mit Auftragsbezug. Reserviert wird nur,
 * was frei vorhanden ist; das Ergebnis kann kleiner als der Bedarf sein.
 */
async function reserveTx(
  tx: Tx,
  args: { organizationId: string; order: { id: string; number: string; storeId: string; customerName: string }; needs: ReserveNeed[]; idempotencyKey: string; actor: Actor; now: Date; goodsReceiptId?: string | null; reason: string },
): Promise<{ reserved: { itemId: string; articleNumber?: string; quantity: string; locationId: string }[]; warnings: StockIssue[] }> {
  const needs = args.needs.filter((n) => n.quantity.gt(0));
  if (!needs.length) return { reserved: [], warnings: [] };
  // Freie Bestände in derselben Reihenfolge wie das Bestandsbuch sperren: gleichzeitige Reservierungen warten aufeinander
  const free = await freeStock(tx, args.organizationId, args.order.storeId, [...new Set(needs.map((n) => n.productId))], { lock: true });
  const plan: { itemId: string; productId: string; locationId: string; quantity: string }[] = [];
  const used = new Map<string, Decimal>(); // productId|locationId → bereits verplant
  for (const n of needs) {
    const balances = (free.get(n.productId)?.balances ?? [])
      .filter((b) => !n.locationIds || n.locationIds.includes(b.locationId))
      .map((b) => ({ locationId: b.locationId, free: new Decimal(b.free).minus(used.get(`${n.productId}|${b.locationId}`) ?? 0).toFixed(3) }));
    for (const a of allocate(n.quantity, balances, n.preferredLocationId)) {
      plan.push({ itemId: n.itemId, productId: n.productId, locationId: a.locationId, quantity: a.quantity });
      const k = `${n.productId}|${a.locationId}`;
      used.set(k, (used.get(k) ?? new Decimal(0)).plus(a.quantity));
    }
  }
  if (!plan.length) return { reserved: [], warnings: [] };
  const posting = await postStockTx(tx, {
    organizationId: args.organizationId,
    type: "RESERVATION",
    idempotencyKey: args.idempotencyKey,
    sourceType: "CustomerOrder",
    sourceId: args.order.id,
    reason: args.reason,
    lines: plan.flatMap((p) => [
      { productId: p.productId, locationId: p.locationId, bucket: "UNRESTRICTED" as const, quantity: new Decimal(p.quantity).neg() },
      { productId: p.productId, locationId: p.locationId, bucket: "RESERVED" as const, quantity: p.quantity },
    ]),
    actor: args.actor,
    now: args.now,
    negativeCheck: "STRICT",
  });
  await tx.stockReservation.createMany({
    data: plan.map((p) => ({
      organizationId: args.organizationId,
      productId: p.productId,
      locationId: p.locationId,
      quantity: p.quantity,
      reference: `${args.order.number} · ${args.order.customerName}`.slice(0, 120),
      note: args.reason,
      customerOrderId: args.order.id,
      customerOrderItemId: p.itemId,
      goodsReceiptId: args.goodsReceiptId ?? null,
      createdById: args.actor.userId,
      createdByName: args.actor.userName,
      createdAt: args.now,
    })),
  });
  return { reserved: plan.map((p) => ({ itemId: p.itemId, quantity: p.quantity, locationId: p.locationId })), warnings: posting.warnings };
}

/** Löst aktive Reservierungen auf (reserviert → frei) und schließt sie. */
async function releaseTx(tx: Tx, args: { organizationId: string; orderId: string; reservations: { id: string; productId: string; locationId: string; quantity: Prisma.Decimal }[]; reason: string; actor: Actor; now: Date; idempotencyKey: string }) {
  if (!args.reservations.length) return;
  await postStockTx(tx, {
    organizationId: args.organizationId,
    type: "RESERVATION_RELEASE",
    idempotencyKey: args.idempotencyKey,
    sourceType: "CustomerOrder",
    sourceId: args.orderId,
    reason: args.reason,
    lines: args.reservations.flatMap((r) => [
      { productId: r.productId, locationId: r.locationId, bucket: "RESERVED" as const, quantity: new Decimal(r.quantity.toString()).neg() },
      { productId: r.productId, locationId: r.locationId, bucket: "UNRESTRICTED" as const, quantity: r.quantity.toString() },
    ]),
    actor: args.actor,
    now: args.now,
    negativeCheck: "STRICT",
  });
  const u = await tx.stockReservation.updateMany({ where: { id: { in: args.reservations.map((r) => r.id) }, status: "ACTIVE" }, data: { status: "RELEASED", closedAt: args.now, closedByName: args.actor.userName, closeReason: args.reason } });
  if (u.count !== args.reservations.length) throw new ConflictError("Eine Reservierung wurde zwischenzeitlich geändert. Bitte neu laden.");
}

/** Bestimmt den Status eines bestätigten Auftrags aus den Mengen neu und speichert ihn. */
async function syncStatusTx(tx: Tx, orderId: string, now: Date): Promise<CustomerOrderStatus> {
  const o = await tx.customerOrder.findUniqueOrThrow({ where: { id: orderId }, include: { items: { include: { reservations: { where: { status: "ACTIVE" }, select: { quantity: true } } } } } });
  if (!isActive(o.status)) return o.status;
  const next = fulfillmentStatus(
    o.items.map((i) => ({ quantity: i.quantity.toFixed(3), delivered: i.deliveredQuantity.toFixed(3), reserved: i.reservations.reduce((s, r) => s.plus(r.quantity.toString()), new Decimal(0)).toFixed(3) })),
  );
  if (next !== o.status) {
    await tx.customerOrder.update({
      where: { id: orderId },
      data: { status: next, version: { increment: 1 }, ...(next === "READY" ? { readyAt: now } : {}), ...(next === "COMPLETED" ? { completedAt: now } : {}) },
    });
  }
  return next;
}

/** Bedarf je Position: offene, noch nicht reservierte Menge */
function needsOf(o: OrderRow, filter?: (i: OrderRow["items"][number]) => boolean): ReserveNeed[] {
  return o.items
    .filter((i) => !filter || filter(i))
    .map((i) => ({ itemId: i.id, productId: i.productId, quantity: new Decimal(shortfall(i.quantity.toFixed(3), i.deliveredQuantity.toFixed(3), reservedOf(i))), preferredLocationId: null }));
}

// ─────────────────────────────────────────────────────────────
// Bestätigen, Reservieren, Öffnen, Stornieren
// ─────────────────────────────────────────────────────────────

/**
 * Bestätigt ein Angebot bzw. einen Auftrag: Positionen werden unveränderlich, der freie Bestand des
 * Marktes wird sofort reserviert. Fehlende Mengen bleiben als Fehlmenge offen (beschaffen).
 */
export async function confirmSalesOrder(ctx: InventoryContext, id: string, input: { version?: number } = {}, clock: Clock = {}): Promise<SalesOrderView & { warnings: { code: string; message: string }[] }> {
  requirePermission(ctx, "order.manage");
  const now = clock.now ?? new Date();
  const o = await loadEditable(ctx, id);
  if (!o.items.length) throw new ValidationError("Der Auftrag hat keine Positionen.", { _form: ["Bitte mindestens eine Position erfassen."] });
  if (!o.customer.isActive) throw new ValidationError("Der Kunde ist deaktiviert.", { customerId: ["Kunde ist deaktiviert."] });
  const blocked = o.items.filter((i) => NOT_SALEABLE.includes(i.product.status));
  if (blocked.length) throw new ValidationError(`Gesperrte oder ausgelistete Artikel können nicht verkauft werden: ${blocked.map((i) => i.product.articleNumber).join(", ")}.`, { _form: ["Bitte die Positionen entfernen."] });
  const actor = actorOf(ctx);
  const result = await db.$transaction(async (tx) => {
    await lockOrder(tx, id);
    const u = await tx.customerOrder.updateMany({
      where: { id, status: o.status, ...(input.version ? { version: input.version } : {}) },
      data: { status: "CONFIRMED", confirmedAt: now, confirmedByName: ctx.userName, version: { increment: 1 } },
    });
    if (u.count === 0) throw new ConflictError("Der Auftrag wurde zwischenzeitlich geändert. Bitte neu laden.", { reason: "STALE_VERSION" });
    const fresh = await loadRow(ctx.organizationId, id, tx);
    const r = await reserveTx(tx, { organizationId: ctx.organizationId, order: { id, number: o.number, storeId: o.storeId, customerName: o.customer.name }, needs: needsOf(fresh), idempotencyKey: `KA-RES:${id}:${randomUUID()}`, actor, now, reason: `Kundenauftrag ${o.number}` });
    const status = await syncStatusTx(tx, id, now);
    await audit(tx, ctx.organizationId, actor, id, "CONFIRM", { from: o.status, status, reserved: r.reserved.length, total: orderTotals(o.items.map((i) => ({ quantity: i.quantity.toFixed(3), unitPrice: i.unitPrice.toFixed(4), discountPercent: i.discountPercent.toFixed(2), taxRatePercent: i.taxRatePercent.toFixed(2) }))).gross });
    return r;
  }, TX_OPTIONS);
  return { ...(await getSalesOrder(ctx, id, clock)), warnings: result.warnings };
}

/** Reserviert die noch fehlenden Mengen aus inzwischen freiem Bestand (z. B. nach Umlagerung oder Wareneingang ohne Kundenbezug). */
export async function reserveSalesOrder(ctx: InventoryContext, id: string, clock: Clock = {}): Promise<SalesOrderView & { reservedLines: number }> {
  requirePermission(ctx, "order.manage");
  const now = clock.now ?? new Date();
  const o = await loadRow(ctx.organizationId, id);
  if (!isActive(o.status)) throw new ConflictError(`Reservieren ist nur für bestätigte, offene Aufträge möglich (Status „${SALES_STATUS_LABELS[o.status]}“).`, { status: o.status });
  const actor = actorOf(ctx);
  const n = await db.$transaction(async (tx) => {
    await lockOrder(tx, id);
    const fresh = await loadRow(ctx.organizationId, id, tx);
    if (!isActive(fresh.status)) throw new ConflictError("Der Auftrag wurde zwischenzeitlich geändert. Bitte neu laden.");
    const r = await reserveTx(tx, { organizationId: ctx.organizationId, order: { id, number: o.number, storeId: o.storeId, customerName: o.customer.name }, needs: needsOf(fresh), idempotencyKey: `KA-RES:${id}:${randomUUID()}`, actor, now, reason: `Kundenauftrag ${o.number}` });
    if (r.reserved.length) {
      await syncStatusTx(tx, id, now);
      await audit(tx, ctx.organizationId, actor, id, "RESERVE", { lines: r.reserved.map((x) => ({ itemId: x.itemId, quantity: x.quantity })) });
    }
    return new Set(r.reserved.map((x) => x.itemId)).size;
  }, TX_OPTIONS);
  return { ...(await getSalesOrder(ctx, id, clock)), reservedLines: n };
}

/**
 * Öffnet einen bestätigten Auftrag zur Bearbeitung (nur ohne Ausgabe): Reservierungen werden
 * aufgelöst, der Auftrag ist wieder „in Erfassung“.
 */
export async function reopenSalesOrder(ctx: InventoryContext, id: string, clock: Clock = {}): Promise<SalesOrderView> {
  requirePermission(ctx, "order.manage");
  const now = clock.now ?? new Date();
  const o = await loadRow(ctx.organizationId, id);
  if (o.status !== "CONFIRMED" && o.status !== "READY") throw new ConflictError("Nur bestätigte Aufträge ohne Ausgabe können zur Bearbeitung geöffnet werden.", { status: o.status });
  const actor = actorOf(ctx);
  await db.$transaction(async (tx) => {
    await lockOrder(tx, id);
    const fresh = await loadRow(ctx.organizationId, id, tx);
    if (fresh.status !== "CONFIRMED" && fresh.status !== "READY") throw new ConflictError("Der Auftrag wurde zwischenzeitlich geändert. Bitte neu laden.");
    if (fresh.items.some((i) => i.deliveredQuantity.gt(0))) throw new ConflictError("Aus dem Auftrag wurde bereits Ware ausgegeben.");
    const reservations = fresh.items.flatMap((i) => i.reservations);
    await releaseTx(tx, { organizationId: ctx.organizationId, orderId: id, reservations, reason: `Kundenauftrag ${o.number} zur Bearbeitung geöffnet`, actor, now, idempotencyKey: `KA-REL:${id}:${randomUUID()}` });
    await tx.customerOrder.update({ where: { id }, data: { status: "DRAFT", confirmedAt: null, confirmedByName: null, readyAt: null, version: { increment: 1 } } });
    await audit(tx, ctx.organizationId, actor, id, "REOPEN", { from: fresh.status, released: reservations.length });
  }, TX_OPTIONS);
  return getSalesOrder(ctx, id, clock);
}

/**
 * Storniert ein Angebot bzw. einen Auftrag (Reservierungen werden aufgelöst). Nach einer Teilausgabe
 * wird der offene Rest storniert und der Auftrag abgeschlossen. Bestellungen beim Lieferanten bleiben
 * bestehen und werden im Einkauf entschieden (Hinweis in der Ansicht).
 */
export async function cancelSalesOrder(ctx: InventoryContext, id: string, input: unknown, clock: Clock = {}): Promise<SalesOrderView> {
  requirePermission(ctx, "order.manage");
  const now = clock.now ?? new Date();
  const v = parse(salesCloseSchema, input);
  const o = await loadRow(ctx.organizationId, id);
  if ((DONE_STATUSES as readonly string[]).includes(o.status)) throw new ConflictError(`Der Auftrag ist bereits abgeschlossen (${SALES_STATUS_LABELS[o.status]}).`, { status: o.status });
  const actor = actorOf(ctx);
  await db.$transaction(async (tx) => {
    await lockOrder(tx, id);
    const fresh = await loadRow(ctx.organizationId, id, tx);
    if ((DONE_STATUSES as readonly string[]).includes(fresh.status)) throw new ConflictError("Der Auftrag wurde zwischenzeitlich abgeschlossen. Bitte neu laden.");
    const reservations = fresh.items.flatMap((i) => i.reservations);
    await releaseTx(tx, { organizationId: ctx.organizationId, orderId: id, reservations, reason: `Kundenauftrag ${o.number} storniert: ${v.reason}`.slice(0, 200), actor, now, idempotencyKey: `KA-REL:${id}:${randomUUID()}` });
    const target = fresh.status === "PARTIALLY_DELIVERED" ? "CLOSED" : "CANCELLED";
    await tx.customerOrder.update({ where: { id }, data: { status: target, closedAt: now, closedByName: ctx.userName, closeReason: v.reason, version: { increment: 1 } } });
    await audit(tx, ctx.organizationId, actor, id, target === "CLOSED" ? "CLOSE" : "CANCEL", { reason: v.reason, from: fresh.status, released: reservations.length });
  }, TX_OPTIONS);
  return getSalesOrder(ctx, id, clock);
}

// ─────────────────────────────────────────────────────────────
// Ausgabe (Abholung bzw. Lieferung)
// ─────────────────────────────────────────────────────────────

export type HandoverResult = SalesOrderView & { replayed: boolean; postingId: string; warnings: StockIssue[] };

/**
 * Gibt Ware aus dem Auftrag aus (auch in Teilmengen). Ausgegeben wird aus den Reservierungen des
 * Auftrags; fehlt eine Reservierung, wird zuerst aus freiem Bestand des Marktes reserviert. Eine
 * Buchung „Warenverkauf / Ausgabe“ bucht die Ware aus dem reservierten Bestand aus.
 * Idempotent über den Schlüssel des Vorgangs (Doppelklick bucht nicht doppelt).
 */
export async function handoverSalesOrder(ctx: InventoryContext, id: string, input: unknown, clock: Clock = {}): Promise<HandoverResult> {
  requirePermission(ctx, "order.fulfill");
  const now = clock.now ?? new Date();
  const v = parse(salesHandoverSchema, input);
  const key = `KA-OUT:${id}:${v.idempotencyKey}`;
  const o = await loadRow(ctx.organizationId, id);
  const previous = await db.stockPosting.findUnique({ where: { organizationId_idempotencyKey: { organizationId: ctx.organizationId, idempotencyKey: key } } });
  if (previous) return { ...(await toView(o, now)), replayed: true, postingId: previous.id, warnings: [] };
  if (!isActive(o.status)) throw new ConflictError(`Ausgabe ist nur aus bestätigten, offenen Aufträgen möglich (Status „${SALES_STATUS_LABELS[o.status]}“).`, { status: o.status });
  const actor = actorOf(ctx);
  try {
    const posting = await db.$transaction(async (tx) => {
      await lockOrder(tx, id);
      const fresh = await loadRow(ctx.organizationId, id, tx);
      if (!isActive(fresh.status)) throw new ConflictError("Der Auftrag wurde zwischenzeitlich geändert. Bitte neu laden.");
      // Mengen prüfen: höchstens die offene Menge, in der Einheit zulässig
      const lines = v.lines.map((l) => {
        const item = fresh.items.find((i) => i.id === l.itemId);
        if (!item) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { lines: ["Position nicht gefunden."] });
        const qc = checkQuantity(l.quantity, { unitDecimals: item.product.baseUnit.decimals, unitLabel: item.product.baseUnit.name });
        if (!qc.ok) throw new ValidationError(`${item.product.articleNumber}: ${qc.message}`, { [`lines.${item.id}`]: [qc.message] });
        const open = new Decimal(openQuantity(item.quantity.toFixed(3), item.deliveredQuantity.toFixed(3)));
        if (qc.value.gt(open)) {
          const msg = `Höchstens ${fmtQty(open)} ${item.product.baseUnit.code} offen.`;
          throw new ValidationError(`${item.product.articleNumber}: ${msg}`, { [`lines.${item.id}`]: [msg] });
        }
        return { item, quantity: qc.value };
      });
      // Fehlende Reservierungen aus freiem Bestand ergänzen
      const missing = lines
        .map((l) => ({ itemId: l.item.id, productId: l.item.productId, quantity: Decimal.max(l.quantity.minus(reservedOf(l.item)), 0) }))
        .filter((n) => n.quantity.gt(0));
      if (missing.length) {
        const r = await reserveTx(tx, { organizationId: ctx.organizationId, order: { id, number: o.number, storeId: o.storeId, customerName: o.customer.name }, needs: missing, idempotencyKey: `KA-RES-OUT:${id}:${v.idempotencyKey}`, actor, now, reason: `Kundenauftrag ${o.number} (Ausgabe)` });
        for (const m of missing) {
          const got = r.reserved.filter((x) => x.itemId === m.itemId).reduce((s, x) => s.plus(x.quantity), new Decimal(0));
          if (got.lt(m.quantity)) {
            const item = fresh.items.find((i) => i.id === m.itemId)!;
            throw new InsufficientStockError(`${item.product.articleNumber} ${item.product.name}: nicht genug Ware im Markt. Reserviert ${fmtQty(reservedOf(item))}, frei verfügbar ${fmtQty(got)} ${item.product.baseUnit.code}.`, { itemId: m.itemId, productId: item.productId });
          }
        }
      }
      const reservations = await tx.stockReservation.findMany({ where: { customerOrderId: id, customerOrderItemId: { in: lines.map((l) => l.item.id) }, status: "ACTIVE" }, orderBy: { createdAt: "asc" } });
      const ledger: { productId: string; locationId: string; bucket: "RESERVED"; quantity: Decimal }[] = [];
      const splits: { id: string; take: string; remainder: string }[] = [];
      for (const l of lines) {
        const own = reservations.filter((r) => r.customerOrderItemId === l.item.id).map((r) => ({ id: r.id, quantity: r.quantity.toFixed(3) }));
        for (const c of consumeReservations(l.quantity, own)) {
          const r = reservations.find((x) => x.id === c.id)!;
          ledger.push({ productId: r.productId, locationId: r.locationId, bucket: "RESERVED", quantity: new Decimal(c.take).neg() });
          splits.push(c);
        }
      }
      const label = o.fulfillment === "DELIVERY" ? "Lieferung" : "Abholung";
      const posting = await postStockTx(tx, {
        organizationId: ctx.organizationId,
        type: "SALE",
        idempotencyKey: key,
        sourceType: "CustomerOrder",
        sourceId: id,
        reason: `Kundenauftrag ${o.number} (${label})`,
        note: v.note,
        lines: ledger,
        actor,
        now,
        negativeCheck: "STRICT",
      });
      for (const s of splits) {
        const r = reservations.find((x) => x.id === s.id)!;
        const rest = new Decimal(s.remainder);
        const reason = rest.gt(0) ? `Teilausgabe ${fmtQty(s.take)}, Rest ${fmtQty(rest)} neu reserviert` : `Ausgabe ${o.number}`;
        const u = await tx.stockReservation.updateMany({ where: { id: r.id, status: "ACTIVE" }, data: { status: "CONSUMED", closedAt: now, closedByName: ctx.userName, closeReason: reason } });
        if (u.count === 0) throw new ConflictError("Eine Reservierung wurde zwischenzeitlich geändert. Bitte neu laden.");
        if (rest.gt(0)) {
          await tx.stockReservation.create({
            data: { organizationId: ctx.organizationId, productId: r.productId, locationId: r.locationId, quantity: rest.toFixed(3), reference: r.reference, note: r.note, customerOrderId: id, customerOrderItemId: r.customerOrderItemId, goodsReceiptId: r.goodsReceiptId, createdById: ctx.userId, createdByName: ctx.userName, createdAt: now },
          });
        }
      }
      for (const l of lines) await tx.customerOrderItem.update({ where: { id: l.item.id }, data: { deliveredQuantity: { increment: l.quantity.toFixed(3) } } });
      const status = await syncStatusTx(tx, id, now);
      await audit(tx, ctx.organizationId, actor, id, "HANDOVER", { postingId: posting.postingId, status, lines: lines.map((l) => ({ articleNumber: l.item.product.articleNumber, quantity: l.quantity.toFixed(3) })) });
      return posting;
    }, TX_OPTIONS);
    return { ...(await getSalesOrder(ctx, id, clock)), replayed: false, postingId: posting.postingId, warnings: posting.warnings };
  } catch (e) {
    // Gleichzeitige Wiederholung mit demselben Schlüssel: die andere Anfrage hat gebucht
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const again = await db.stockPosting.findUnique({ where: { organizationId_idempotencyKey: { organizationId: ctx.organizationId, idempotencyKey: key } } });
      if (again) return { ...(await getSalesOrder(ctx, id, clock)), replayed: true, postingId: again.id, warnings: [] };
    }
    throw e;
  }
}

// ─────────────────────────────────────────────────────────────
// Beschaffung fehlender Ware (Kundenbestellung beim Lieferanten)
// ─────────────────────────────────────────────────────────────

export type ProcureResult = SalesOrderView & { created: { id: string; number: string; supplierName: string; lines: number }[] };

/**
 * Bestellt fehlende Ware für den Auftrag beim Hauptlieferanten (sonst beim ersten aktiven Lieferanten):
 * je Lieferant ein Bestellentwurf mit Kundenbezug, Menge = Fehlmenge abzüglich bereits bestellter Menge,
 * in der Basiseinheit. Die Bestellung durchläuft danach den normalen Einkaufsablauf (Freigabe, Versand).
 * Beim Wareneingang wird die Ware automatisch für diesen Auftrag reserviert.
 */
export async function procureSalesOrder(ctx: InventoryContext, id: string, input: unknown = {}, clock: Clock = {}): Promise<ProcureResult> {
  requirePermission(ctx, "order.read");
  requirePermission(ctx, "purchase.order");
  const now = clock.now ?? new Date();
  const v = parse(salesProcureSchema, input ?? {});
  const o = await loadRow(ctx.organizationId, id);
  if (!isActive(o.status)) throw new ConflictError("Ware kann nur für bestätigte, offene Aufträge bestellt werden.", { status: o.status });
  const onOrder = onOrderByProduct(o);
  const wanted = o.items
    .filter((i) => !v.itemIds.length || v.itemIds.includes(i.id))
    .map((i) => ({ item: i, quantity: new Decimal(toProcure(shortfall(i.quantity.toFixed(3), i.deliveredQuantity.toFixed(3), reservedOf(i)), (onOrder.get(i.productId) ?? new Decimal(0)).toFixed(3))) }))
    .filter((w) => w.quantity.gt(0));
  if (!wanted.length) throw new ValidationError("Für diesen Auftrag fehlt keine Ware (oder sie ist bereits bestellt).", { _form: ["Nichts zu bestellen."] });

  const products = await Promise.all(wanted.map((w) => loadPurchaseProduct(ctx.organizationId, w.item.productId)));
  const supplierIds = [...new Set(products.flatMap((p) => p.supplierProducts.map((sp) => sp.supplierId)))];
  const suppliers = await db.supplier.findMany({ where: { id: { in: supplierIds }, organizationId: ctx.organizationId, isActive: true } });
  const problems: string[] = [];
  const plan = wanted.map((w, idx) => {
    const p = products[idx];
    const links = p.supplierProducts.filter((sp) => suppliers.some((s) => s.id === sp.supplierId)).sort((a, b) => Number(b.isPreferred) - Number(a.isPreferred) || a.createdAt.getTime() - b.createdAt.getTime());
    const link = links[0];
    if (!link) problems.push(`${p.articleNumber}: kein aktiver Lieferant zugeordnet`);
    else if (!link.listPurchasePrice) problems.push(`${p.articleNumber}: kein Einkaufspreis beim Lieferanten hinterlegt`);
    return { ...w, product: p, link };
  });
  if (problems.length) throw new ValidationError(`Bestellung nicht möglich – bitte im Artikelstamm ergänzen: ${problems.join("; ")}.`, { _form: problems });

  const settings = await loadInventorySettings(ctx.organizationId);
  const storeLocation = await db.warehouseLocation.findFirst({ where: { isActive: true, warehouse: { isActive: true, storeId: o.storeId } }, orderBy: { createdAt: "asc" } });
  const preferred = settings.defaultReceivingLocationId ? await db.warehouseLocation.findFirst({ where: { id: settings.defaultReceivingLocationId, isActive: true, warehouse: { storeId: o.storeId } } }) : null;
  const location = preferred ?? storeLocation;
  if (!location) throw new ValidationError("Für den Markt des Auftrags ist kein aktiver Lagerplatz angelegt.", { _form: ["Kein Lieferort."] });

  const bySupplier = new Map<string, typeof plan>();
  for (const x of plan) bySupplier.set(x.link!.supplierId, [...(bySupplier.get(x.link!.supplierId) ?? []), x]);
  const actor = actorOf(ctx);
  const created = await db.$transaction(async (tx) => {
    await lockOrder(tx, id);
    // Erneut prüfen: parallel könnte bereits bestellt worden sein
    const again = onOrderByProduct(await loadRow(ctx.organizationId, id, tx));
    for (const x of plan) {
      if ((again.get(x.item.productId) ?? new Decimal(0)).gt(onOrder.get(x.item.productId) ?? 0)) {
        throw new ConflictError("Für diesen Auftrag wurde zwischenzeitlich bestellt. Bitte neu laden.", { reason: "ALREADY_ORDERED" });
      }
    }
    const result: ProcureResult["created"] = [];
    for (const [supplierId, lines] of bySupplier) {
      const supplier = suppliers.find((s) => s.id === supplierId)!;
      const leads = lines.map((l) => l.link!.leadTimeDays ?? supplier.leadTimeDays ?? l.product.replenishmentDays ?? null);
      const lead = leads.some((x) => x !== null) ? Math.max(...leads.map((x) => x ?? 0)) : null;
      const po = await createOrderTx(
        tx,
        ctx,
        { supplierId, deliveryLocationId: location.id, expectedDeliveryDate: lead !== null ? berlinDay(new Date(now.getTime() + lead * 86_400_000)) : null, note: `Kundenbestellung ${o.number}${o.customerReference ? ` (${o.customerReference})` : ""}`, source: "CUSTOMER_ORDER", customerOrderId: id },
        now,
      );
      for (const l of lines) await addItemTx(tx, po.id, supplierId, l.product, { orderQuantity: l.quantity.toFixed(3), orderUnitId: l.product.baseUnitId, unitPrice: null, note: `für ${o.number}` });
      result.push({ id: po.id, number: po.number, supplierName: supplier.name, lines: lines.length });
    }
    await audit(tx, ctx.organizationId, actor, id, "PROCURE", { purchaseOrders: result.map((r) => r.number), lines: plan.map((x) => ({ articleNumber: x.product.articleNumber, quantity: x.quantity.toFixed(3) })) });
    return result;
  });
  return { ...(await getSalesOrder(ctx, id, clock)), created };
}

// ─────────────────────────────────────────────────────────────
// Anbindung Wareneingang (Kundenbestellung trifft ein)
// ─────────────────────────────────────────────────────────────

/**
 * Reserviert eingegangene Ware einer Kundenbestellung für den Auftrag (in der Transaktion des
 * Wareneingangs). Reserviert wird je Artikel höchstens die Fehlmenge des Auftrags und nur am
 * Lagerplatz, an dem die Ware eingebucht wurde. Nicht benötigte Mengen bleiben frei.
 */
export async function reserveFromReceiptTx(tx: Tx, input: { organizationId: string; customerOrderId: string; receiptId: string; receiptNumber: string; lines: { productId: string; locationId: string; quantity: string }[]; actor: Actor; now: Date }) {
  await lockOrder(tx, input.customerOrderId);
  const o = await loadRow(input.organizationId, input.customerOrderId, tx);
  if (!isActive(o.status)) return { reserved: 0 };
  const needs: ReserveNeed[] = [];
  for (const i of o.items) {
    let need = new Decimal(shortfall(i.quantity.toFixed(3), i.deliveredQuantity.toFixed(3), reservedOf(i)));
    for (const l of input.lines.filter((x) => x.productId === i.productId)) {
      if (need.lte(0)) break;
      const q = Decimal.min(need, l.quantity);
      if (q.gt(0)) needs.push({ itemId: i.id, productId: i.productId, quantity: q, locationIds: [l.locationId] });
      need = need.minus(q);
    }
  }
  const r = await reserveTx(tx, { organizationId: input.organizationId, order: { id: o.id, number: o.number, storeId: o.storeId, customerName: o.customer.name }, needs, idempotencyKey: `KA-RES-GR:${input.receiptId}:${o.id}`, actor: input.actor, now: input.now, goodsReceiptId: input.receiptId, reason: `Kundenauftrag ${o.number} (Wareneingang ${input.receiptNumber})` });
  if (r.reserved.length) {
    const status = await syncStatusTx(tx, o.id, input.now);
    await audit(tx, input.organizationId, input.actor, o.id, "RESERVE_FROM_RECEIPT", { receipt: input.receiptNumber, status, lines: r.reserved.map((x) => ({ itemId: x.itemId, quantity: x.quantity })) });
  }
  return { reserved: r.reserved.length };
}

/** Storno eines Wareneingangs: löst die daraus entstandenen, noch aktiven Reservierungen wieder auf. */
export async function releaseFromReceiptTx(tx: Tx, input: { organizationId: string; receiptId: string; receiptNumber: string; actor: Actor; now: Date }) {
  const reservations = await tx.stockReservation.findMany({ where: { organizationId: input.organizationId, goodsReceiptId: input.receiptId, status: "ACTIVE", customerOrderId: { not: null } } });
  const byOrder = new Map<string, typeof reservations>();
  for (const r of reservations) byOrder.set(r.customerOrderId!, [...(byOrder.get(r.customerOrderId!) ?? []), r]);
  for (const [orderId, list] of byOrder) {
    await lockOrder(tx, orderId);
    await releaseTx(tx, { organizationId: input.organizationId, orderId, reservations: list, reason: `Wareneingang ${input.receiptNumber} storniert`, actor: input.actor, now: input.now, idempotencyKey: `KA-REL-GR:${input.receiptId}:${orderId}` });
    await syncStatusTx(tx, orderId, input.now);
    await audit(tx, input.organizationId, input.actor, orderId, "RELEASE_FROM_RECEIPT", { receipt: input.receiptNumber, released: list.length });
  }
}

export { FULFILLMENT_LABELS };
