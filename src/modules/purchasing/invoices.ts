import Decimal from "decimal.js";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { isUuid, parse, type Clock, type InventoryContext } from "@/modules/inventory/context";
import { nextDocumentNumber } from "@/modules/inventory/numbers";
import { matchInvoice, TOTAL_TOLERANCE, type Deviation, type Hint, type InvoiceLineInput, type InvoiceMatch } from "./invoice-calc";
import { INVOICE_STATUS_LABELS } from "./labels";
import { loadPurchasingSettings } from "./settings";
import { invoiceCancelSchema, invoiceCreateSchema, invoiceDecisionSchema, invoiceItemCreateSchema, invoiceItemUpdateSchema, invoiceListQuerySchema, invoiceUpdateSchema, type SupplierInvoiceStatus } from "./schema";

/**
 * Rechnungsprüfung: Eingangsrechnungen der Lieferanten werden gegen Bestellung und Wareneingang
 * abgeglichen (dreifacher Abgleich, Regeln in ./invoice-calc.ts).
 *
 * Ablauf: Rechnung zu einer Bestellung erfassen (Positionen mit gelieferter, noch nicht berechneter
 * Menge zum Bestellpreis vorbelegt) → an den Beleg anpassen → abschließen. Ohne Abweichung ist die
 * Rechnung sofort zur Zahlung freigegeben; mit Abweichung entscheidet eine zweite Person (Recht
 * purchase.approve): freigeben mit Begründung oder beim Lieferanten beanstanden. Eine beanstandete
 * Rechnung wird nach Korrektur wieder bearbeitet oder storniert.
 *
 * Als bereits berechnet zählen Rechnungen, die auf Freigabe warten oder freigegeben sind. Den Abgleich
 * gegen andere Rechnungen serialisiert eine Zeilensperre auf die Bestellung.
 */

type Tx = Prisma.TransactionClient;

/** Bestellungen, gegen die Rechnungen erfasst werden können (mindestens bestellt) */
const INVOICEABLE_ORDER_STATUSES = ["ORDERED", "PARTIALLY_RECEIVED", "RECEIVED", "CLOSED"] as const;
/** Rechnungen, deren Mengen als berechnet zählen */
const COUNTING_STATUSES: SupplierInvoiceStatus[] = ["PENDING_APPROVAL", "APPROVED"];
/** Rücksendungen, die die berechenbare Menge mindern */
const RETURN_STATUSES = ["SHIPPED", "CREDITED"] as const;

export type InvoiceLineView = {
  id: string;
  lineNo: number;
  productId: string;
  articleNumber: string;
  name: string;
  baseUnit: string;
  quantity: string;
  unitPrice: string;
  taxRatePercent: string;
  net: string;
  note: string | null;
  order: { lineNo: number; orderedQuantity: string; orderPrice: string; receivedQuantity: string; returnedQuantity: string; invoicedElsewhere: string; openToInvoice: string } | null;
  priceDiffPercent: string | null;
  deviations: Deviation[];
  hints: Hint[];
};

export type InvoiceView = {
  id: string;
  number: string;
  status: SupplierInvoiceStatus;
  statusLabel: string;
  supplier: { id: string; label: string; paymentTerms: string | null };
  order: { id: string; number: string; status: string };
  supplierInvoiceNumber: string;
  invoiceDate: string;
  dueDate: string | null;
  surchargeNet: string;
  printedGrossTotal: string | null;
  note: string | null;
  version: number;
  lines: InvoiceLineView[];
  /** Ordered items not yet on the invoice, with quantity still to invoice */
  missing: { productId: string; articleNumber: string; name: string; openToInvoice: string }[];
  match: Omit<InvoiceMatch, "lines">;
  tolerance: { percent: string; amount: string };
  createdByName: string;
  createdAt: string;
  submittedById: string | null;
  submittedByName: string | null;
  submittedAt: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionComment: string | null;
  cancelledByName: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  history: { id: string; action: string; changes: Record<string, unknown>; userName: string | null; createdAt: string }[];
};

const invoiceInclude = {
  supplier: true,
  purchaseOrder: { select: { id: true, number: true, status: true, supplierId: true } },
  items: { orderBy: { lineNo: "asc" }, include: { product: { include: { baseUnit: true } } } },
} satisfies Prisma.SupplierInvoiceInclude;
type InvoiceRow = Prisma.SupplierInvoiceGetPayload<{ include: typeof invoiceInclude }>;

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const audit = (tx: Tx, ctx: InventoryContext, id: string, action: string, changes: Record<string, unknown> = {}) =>
  tx.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "SupplierInvoice", entityId: id, action, changes: changes as Prisma.InputJsonValue, userId: ctx.userId, userName: ctx.userName } });

async function loadRow(organizationId: string, id: string, client: Tx | typeof db = db): Promise<InvoiceRow> {
  if (!isUuid(id)) throw new NotFoundError("Rechnung nicht gefunden.");
  const r = await client.supplierInvoice.findFirst({ where: { id, organizationId }, include: invoiceInclude });
  if (!r) throw new NotFoundError("Rechnung nicht gefunden.");
  return r;
}

type OrderLine = {
  id: string;
  lineNo: number;
  productId: string;
  articleNumber: string;
  name: string;
  quantity: Decimal;
  unitPrice: Decimal;
  received: Decimal;
  returned: Decimal;
  invoicedElsewhere: Decimal;
  taxRatePercent: string;
};

/** Bestellpositionen mit gelieferter, zurückgesandter und anderweitig berechneter Menge */
async function orderLines(client: Tx | typeof db, orderId: string, excludeInvoiceId: string | null): Promise<OrderLine[]> {
  const items = await client.purchaseOrderItem.findMany({
    where: { orderId },
    orderBy: { lineNo: "asc" },
    include: {
      product: { include: { taxCode: true } },
      receiptItems: { include: { returnItems: { where: { return: { status: { in: [...RETURN_STATUSES] } } }, select: { quantity: true } } } },
      invoiceItems: { where: { invoice: { status: { in: COUNTING_STATUSES }, ...(excludeInvoiceId ? { id: { not: excludeInvoiceId } } : {}) } }, select: { quantity: true } },
    },
  });
  return items.map((i) => ({
    id: i.id,
    lineNo: i.lineNo,
    productId: i.productId,
    articleNumber: i.product.articleNumber,
    name: i.product.name,
    quantity: new Decimal(i.quantity.toString()),
    unitPrice: new Decimal(i.unitPrice.toString()),
    received: new Decimal(i.receivedQuantity.toString()),
    returned: i.receiptItems.reduce((s, r) => r.returnItems.reduce((t, x) => t.plus(x.quantity.toString()), s), new Decimal(0)),
    invoicedElsewhere: i.invoiceItems.reduce((s, x) => s.plus(x.quantity.toString()), new Decimal(0)),
    taxRatePercent: i.product.taxCode?.ratePercent.toFixed(2) ?? "19.00",
  }));
}

const billable = (l: OrderLine) => Decimal.max(l.received.minus(l.returned), 0);
const openToInvoice = (l: OrderLine) => Decimal.max(billable(l).minus(l.invoicedElsewhere), 0);

function matchRow(r: Pick<InvoiceRow, "items" | "surchargeNet" | "printedGrossTotal">, lines: OrderLine[], tolerance: { percent: string; amount: string }): InvoiceMatch {
  const byItem = new Map(lines.map((l) => [l.id, l]));
  const input: InvoiceLineInput[] = r.items.map((i) => {
    const o = i.purchaseOrderItemId ? byItem.get(i.purchaseOrderItemId) : undefined;
    return {
      lineNo: i.lineNo,
      articleNumber: i.product.articleNumber,
      quantity: i.quantity.toString(),
      unitPrice: i.unitPrice.toString(),
      taxRatePercent: i.taxRatePercent.toString(),
      order: o ? { orderedQuantity: o.quantity.toString(), orderPrice: o.unitPrice.toString(), billableQuantity: billable(o).toString(), invoicedElsewhere: o.invoicedElsewhere.toString() } : null,
    };
  });
  return matchInvoice({ lines: input, surchargeNet: r.surchargeNet.toString(), printedGrossTotal: r.printedGrossTotal?.toString() ?? null, tolerance });
}

async function toView(ctx: InventoryContext, r: InvoiceRow): Promise<InvoiceView> {
  const settings = await loadPurchasingSettings(ctx.organizationId);
  const tolerance = { percent: settings.invoicePriceTolerancePercent, amount: settings.invoicePriceToleranceAmount };
  const lines = await orderLines(db, r.purchaseOrderId, r.id);
  const byItem = new Map(lines.map((l) => [l.id, l]));
  const live = matchRow(r, lines, tolerance);
  // Nach dem Abschließen gelten die gespeicherten Abweichungen (Stand der Entscheidung)
  const frozen = r.status !== "DRAFT" && r.grossTotal !== null;
  const deviations = frozen ? (r.deviations as unknown as Deviation[]) : live.deviations;
  const onInvoice = new Set(r.items.map((i) => i.productId));
  const history = await db.auditLog.findMany({ where: { organizationId: ctx.organizationId, entityType: "SupplierInvoice", entityId: r.id }, orderBy: { createdAt: "asc" } });
  return {
    id: r.id,
    number: r.number,
    status: r.status,
    statusLabel: INVOICE_STATUS_LABELS[r.status],
    supplier: { id: r.supplier.id, label: `${r.supplier.supplierNumber} ${r.supplier.name}`, paymentTerms: r.supplier.paymentTerms },
    order: { id: r.purchaseOrder.id, number: r.purchaseOrder.number, status: r.purchaseOrder.status },
    supplierInvoiceNumber: r.supplierInvoiceNumber,
    invoiceDate: day(r.invoiceDate)!,
    dueDate: day(r.dueDate),
    surchargeNet: r.surchargeNet.toFixed(2),
    printedGrossTotal: r.printedGrossTotal?.toFixed(2) ?? null,
    note: r.note,
    version: r.version,
    lines: r.items.map((i, idx) => {
      const o = i.purchaseOrderItemId ? byItem.get(i.purchaseOrderItemId) : undefined;
      const m = live.lines[idx];
      return {
        id: i.id,
        lineNo: i.lineNo,
        productId: i.productId,
        articleNumber: i.product.articleNumber,
        name: i.product.name,
        baseUnit: i.product.baseUnit.code,
        quantity: i.quantity.toFixed(3),
        unitPrice: i.unitPrice.toFixed(4),
        taxRatePercent: i.taxRatePercent.toFixed(2),
        net: m.net,
        note: i.note,
        order: o ? { lineNo: o.lineNo, orderedQuantity: o.quantity.toFixed(3), orderPrice: o.unitPrice.toFixed(4), receivedQuantity: o.received.toFixed(3), returnedQuantity: o.returned.toFixed(3), invoicedElsewhere: o.invoicedElsewhere.toFixed(3), openToInvoice: openToInvoice(o).toFixed(3) } : null,
        priceDiffPercent: m.priceDiffPercent,
        deviations: frozen ? deviations.filter((d) => d.lineNo === i.lineNo) : m.deviations,
        hints: m.hints,
      };
    }),
    missing: r.status === "DRAFT" ? lines.filter((l) => !onInvoice.has(l.productId) && openToInvoice(l).gt(0)).map((l) => ({ productId: l.productId, articleNumber: l.articleNumber, name: l.name, openToInvoice: openToInvoice(l).toFixed(3) })) : [],
    match: frozen
      ? { ...live, net: r.netTotal!.toFixed(2), tax: r.taxTotal!.toFixed(2), gross: r.grossTotal!.toFixed(2), deviations, deviationAmount: r.deviationAmount?.toFixed(2) ?? "0.00", totalDifference: r.printedGrossTotal ? r.printedGrossTotal.minus(r.grossTotal!).toFixed(2) : null, totalMatches: true }
      : (({ lines: _l, ...rest }) => rest)(live),
    tolerance,
    createdByName: r.createdByName,
    createdAt: r.createdAt.toISOString(),
    submittedById: r.submittedById,
    submittedByName: r.submittedByName,
    submittedAt: r.submittedAt?.toISOString() ?? null,
    decidedByName: r.decidedByName,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    decisionComment: r.decisionComment,
    cancelledByName: r.cancelledByName,
    cancelledAt: r.cancelledAt?.toISOString() ?? null,
    cancelReason: r.cancelReason,
    history: history.map((h) => ({ id: h.id, action: h.action, changes: (h.changes ?? {}) as Record<string, unknown>, userName: h.userName, createdAt: h.createdAt.toISOString() })),
  };
}

export async function getInvoice(ctx: InventoryContext, id: string): Promise<InvoiceView> {
  requirePermission(ctx, "purchase.read");
  return toView(ctx, await loadRow(ctx.organizationId, id));
}

// ─────────────────────────────────────────────────────────────
// Übersicht
// ─────────────────────────────────────────────────────────────

export type InvoiceSummary = {
  id: string;
  number: string;
  status: SupplierInvoiceStatus;
  supplierLabel: string;
  supplierInvoiceNumber: string;
  orderId: string;
  orderNumber: string;
  invoiceDate: string;
  dueDate: string | null;
  grossTotal: string | null;
  deviationCount: number;
  deviationAmount: string | null;
};

const LIST_FILTER: Record<string, Prisma.SupplierInvoiceWhereInput> = {
  OPEN: { status: { in: ["DRAFT", "PENDING_APPROVAL", "DISPUTED"] } },
  DRAFT: { status: "DRAFT" },
  PENDING_APPROVAL: { status: "PENDING_APPROVAL" },
  DISPUTED: { status: "DISPUTED" },
  APPROVED: { status: "APPROVED" },
  CANCELLED: { status: "CANCELLED" },
  ALL: {},
};

export async function listInvoices(ctx: InventoryContext, rawQuery: unknown = {}): Promise<{ items: InvoiceSummary[]; counts: Record<string, number> }> {
  requirePermission(ctx, "purchase.read");
  const q = parse(invoiceListQuerySchema, rawQuery);
  const base: Prisma.SupplierInvoiceWhereInput = {
    organizationId: ctx.organizationId,
    ...(q.supplierId ? { supplierId: q.supplierId } : {}),
    ...(q.q ? { OR: [{ number: { contains: q.q, mode: "insensitive" } }, { supplierInvoiceNumber: { contains: q.q, mode: "insensitive" } }, { purchaseOrder: { number: { contains: q.q, mode: "insensitive" } } }, { supplier: { name: { contains: q.q, mode: "insensitive" } } }] } : {}),
  };
  const [rows, grouped] = await Promise.all([
    db.supplierInvoice.findMany({ where: { ...base, ...LIST_FILTER[q.status] }, include: { supplier: true, purchaseOrder: { select: { number: true } } }, orderBy: { createdAt: "desc" }, take: 200 }),
    db.supplierInvoice.groupBy({ by: ["status"], where: base, _count: true }),
  ]);
  const byStatus = Object.fromEntries(grouped.map((g) => [g.status, g._count]));
  const counts: Record<string, number> = {};
  for (const [k, w] of Object.entries(LIST_FILTER)) {
    const st = w.status;
    counts[k] = st === undefined ? grouped.reduce((s, g) => s + g._count, 0) : typeof st === "string" ? byStatus[st] ?? 0 : ((st as { in: string[] }).in ?? []).reduce((s, x) => s + (byStatus[x] ?? 0), 0);
  }
  return {
    counts,
    items: rows.map((r) => ({
      id: r.id,
      number: r.number,
      status: r.status,
      supplierLabel: `${r.supplier.supplierNumber} ${r.supplier.name}`,
      supplierInvoiceNumber: r.supplierInvoiceNumber,
      orderId: r.purchaseOrderId,
      orderNumber: r.purchaseOrder.number,
      invoiceDate: day(r.invoiceDate)!,
      dueDate: day(r.dueDate),
      grossTotal: (r.grossTotal ?? r.printedGrossTotal)?.toFixed(2) ?? null,
      deviationCount: (r.deviations as unknown[]).length,
      deviationAmount: r.deviationAmount?.toFixed(2) ?? null,
    })),
  };
}

/** Rechnungen einer Bestellung (für die Bestellseite) */
export async function invoicesForOrder(ctx: InventoryContext, orderId: string): Promise<InvoiceSummary[]> {
  requirePermission(ctx, "purchase.read");
  const rows = await db.supplierInvoice.findMany({ where: { organizationId: ctx.organizationId, purchaseOrderId: orderId }, include: { supplier: true, purchaseOrder: { select: { number: true } } }, orderBy: { createdAt: "asc" } });
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    status: r.status,
    supplierLabel: r.supplier.name,
    supplierInvoiceNumber: r.supplierInvoiceNumber,
    orderId: r.purchaseOrderId,
    orderNumber: r.purchaseOrder.number,
    invoiceDate: day(r.invoiceDate)!,
    dueDate: day(r.dueDate),
    grossTotal: (r.grossTotal ?? r.printedGrossTotal)?.toFixed(2) ?? null,
    deviationCount: (r.deviations as unknown[]).length,
    deviationAmount: r.deviationAmount?.toFixed(2) ?? null,
  }));
}

/** Bestellungen, zu denen eine Rechnung erfasst werden kann (Auswahl im Formular) */
export async function invoiceableOrders(ctx: InventoryContext): Promise<{ id: string; label: string }[]> {
  requirePermission(ctx, "purchase.read");
  const rows = await db.purchaseOrder.findMany({
    where: { organizationId: ctx.organizationId, status: { in: [...INVOICEABLE_ORDER_STATUSES] }, items: { some: { receivedQuantity: { gt: 0 } } } },
    include: { supplier: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: 300,
  });
  return rows.map((o) => ({ id: o.id, label: `${o.number} · ${o.supplier.name}` }));
}

// ─────────────────────────────────────────────────────────────
// Erfassen
// ─────────────────────────────────────────────────────────────

async function assertUniqueNumber(client: Tx | typeof db, organizationId: string, supplierId: string, supplierInvoiceNumber: string, excludeId: string | null) {
  const dup = await client.supplierInvoice.findFirst({
    where: { organizationId, supplierId, supplierInvoiceNumber: { equals: supplierInvoiceNumber, mode: "insensitive" }, status: { not: "CANCELLED" }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { number: true },
  });
  if (dup) throw new ConflictError(`Die Rechnungsnummer ${supplierInvoiceNumber} ist für diesen Lieferanten bereits erfasst (${dup.number}).`, { code: "DUPLICATE_INVOICE", fieldErrors: { supplierInvoiceNumber: ["Bereits erfasst."] } });
}

/** Unique-Verletzung (gleichzeitige Doppelerfassung) als Konflikt melden */
function rethrowDuplicate(e: unknown, supplierInvoiceNumber: string): never {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new ConflictError(`Die Rechnungsnummer ${supplierInvoiceNumber} ist für diesen Lieferanten bereits erfasst.`, { code: "DUPLICATE_INVOICE" });
  throw e;
}

/**
 * Legt eine Rechnung zu einer Bestellung an. Positionen werden mit der gelieferten, noch nicht
 * berechneten Menge zum Bestellpreis vorbelegt und anschließend an den Beleg angepasst.
 */
export async function createInvoice(ctx: InventoryContext, input: unknown, clock: Clock = {}): Promise<InvoiceView> {
  requirePermission(ctx, "purchase.order");
  const now = clock.now ?? new Date();
  const v = parse(invoiceCreateSchema, input);
  const order = await db.purchaseOrder.findFirst({ where: { id: v.purchaseOrderId, organizationId: ctx.organizationId } });
  if (!order) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { purchaseOrderId: ["Bestellung nicht gefunden."] });
  if (!(INVOICEABLE_ORDER_STATUSES as readonly string[]).includes(order.status)) throw new ValidationError("Rechnungen können erst zu übermittelten Bestellungen erfasst werden.", { purchaseOrderId: ["Bestellung ist noch nicht bestellt oder storniert."] });
  await assertUniqueNumber(db, ctx.organizationId, order.supplierId, v.supplierInvoiceNumber, null);
  let id = "";
  try {
    await db.$transaction(async (tx) => {
      const lines = await orderLines(tx, order.id, null);
      const number = await nextDocumentNumber(tx, ctx.organizationId, "RE", now);
      const created = await tx.supplierInvoice.create({
        data: {
          organizationId: ctx.organizationId,
          number,
          supplierId: order.supplierId,
          purchaseOrderId: order.id,
          supplierInvoiceNumber: v.supplierInvoiceNumber,
          invoiceDate: new Date(`${v.invoiceDate}T00:00:00Z`),
          dueDate: v.dueDate ? new Date(`${v.dueDate}T00:00:00Z`) : null,
          printedGrossTotal: v.printedGrossTotal,
          surchargeNet: v.surchargeNet ?? "0",
          note: v.note,
          createdById: ctx.userId,
          createdByName: ctx.userName,
          createdAt: now,
        },
      });
      id = created.id;
      let lineNo = 0;
      for (const l of lines) {
        const open = openToInvoice(l);
        if (open.lte(0)) continue;
        await tx.supplierInvoiceItem.create({ data: { invoiceId: id, lineNo: ++lineNo, productId: l.productId, purchaseOrderItemId: l.id, quantity: open.toFixed(3), unitPrice: l.unitPrice.toFixed(4), taxRatePercent: l.taxRatePercent } });
      }
      await audit(tx, ctx, id, "CREATE", { order: order.number, supplierInvoiceNumber: v.supplierInvoiceNumber, lines: lineNo });
    });
  } catch (e) {
    rethrowDuplicate(e, v.supplierInvoiceNumber);
  }
  return getInvoice(ctx, id);
}

async function loadDraft(ctx: InventoryContext, id: string, client: Tx | typeof db = db): Promise<InvoiceRow> {
  const r = await loadRow(ctx.organizationId, id, client);
  if (r.status !== "DRAFT") throw new ConflictError("Die Rechnung ist abgeschlossen und kann nicht mehr geändert werden.", { status: r.status });
  return r;
}

export async function updateInvoice(ctx: InventoryContext, id: string, input: unknown): Promise<InvoiceView> {
  requirePermission(ctx, "purchase.order");
  const v = parse(invoiceUpdateSchema, input);
  const r = await loadDraft(ctx, id);
  await assertUniqueNumber(db, ctx.organizationId, r.supplierId, v.supplierInvoiceNumber, id);
  try {
    await db.$transaction(async (tx) => {
      const u = await tx.supplierInvoice.updateMany({
        where: { id, status: "DRAFT", version: v.version },
        data: {
          supplierInvoiceNumber: v.supplierInvoiceNumber,
          invoiceDate: new Date(`${v.invoiceDate}T00:00:00Z`),
          dueDate: v.dueDate ? new Date(`${v.dueDate}T00:00:00Z`) : null,
          printedGrossTotal: v.printedGrossTotal,
          surchargeNet: v.surchargeNet ?? "0",
          note: v.note,
          version: { increment: 1 },
        },
      });
      if (u.count === 0) throw new ConflictError("Die Rechnung wurde zwischenzeitlich geändert. Bitte neu laden.");
      await audit(tx, ctx, id, "UPDATE", { supplierInvoiceNumber: v.supplierInvoiceNumber, printedGrossTotal: v.printedGrossTotal, surchargeNet: v.surchargeNet });
    });
  } catch (e) {
    rethrowDuplicate(e, v.supplierInvoiceNumber);
  }
  return getInvoice(ctx, id);
}

export async function addInvoiceItem(ctx: InventoryContext, id: string, input: unknown): Promise<InvoiceView> {
  requirePermission(ctx, "purchase.order");
  const v = parse(invoiceItemCreateSchema, input);
  const r = await loadDraft(ctx, id);
  const product = await db.product.findFirst({ where: { id: v.productId, organizationId: ctx.organizationId }, include: { taxCode: true } });
  if (!product) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { productId: ["Artikel nicht gefunden."] });
  if (r.items.some((i) => i.productId === product.id)) throw new ConflictError(`Artikel ${product.articleNumber} steht bereits auf der Rechnung. Bitte die Position ändern.`);
  const poItem = await db.purchaseOrderItem.findFirst({ where: { orderId: r.purchaseOrderId, productId: product.id } });
  await db.$transaction(async (tx) => {
    const lineNo = (r.items.at(-1)?.lineNo ?? 0) + 1;
    await tx.supplierInvoiceItem.create({ data: { invoiceId: id, lineNo, productId: product.id, purchaseOrderItemId: poItem?.id ?? null, quantity: v.quantity, unitPrice: v.unitPrice, taxRatePercent: product.taxCode?.ratePercent ?? "19.00", note: v.note } });
    await tx.supplierInvoice.update({ where: { id }, data: { version: { increment: 1 } } });
    await audit(tx, ctx, id, "ITEM_ADD", { articleNumber: product.articleNumber, quantity: v.quantity, unitPrice: v.unitPrice, ordered: Boolean(poItem) });
  });
  return getInvoice(ctx, id);
}

export async function updateInvoiceItem(ctx: InventoryContext, id: string, itemId: string, input: unknown): Promise<InvoiceView> {
  requirePermission(ctx, "purchase.order");
  const v = parse(invoiceItemUpdateSchema, input);
  const r = await loadDraft(ctx, id);
  const item = r.items.find((i) => i.id === itemId);
  if (!item) throw new NotFoundError("Position nicht gefunden.");
  await db.$transaction(async (tx) => {
    await tx.supplierInvoiceItem.update({ where: { id: itemId }, data: { quantity: v.quantity, unitPrice: v.unitPrice, note: v.note } });
    await tx.supplierInvoice.update({ where: { id }, data: { version: { increment: 1 } } });
    await audit(tx, ctx, id, "ITEM_UPDATE", { articleNumber: item.product.articleNumber, quantity: { old: item.quantity.toFixed(3), new: v.quantity }, unitPrice: { old: item.unitPrice.toFixed(4), new: v.unitPrice } });
  });
  return getInvoice(ctx, id);
}

export async function removeInvoiceItem(ctx: InventoryContext, id: string, itemId: string): Promise<InvoiceView> {
  requirePermission(ctx, "purchase.order");
  const r = await loadDraft(ctx, id);
  const item = r.items.find((i) => i.id === itemId);
  if (!item) throw new NotFoundError("Position nicht gefunden.");
  await db.$transaction(async (tx) => {
    await tx.supplierInvoiceItem.delete({ where: { id: itemId } });
    await tx.supplierInvoice.update({ where: { id }, data: { version: { increment: 1 } } });
    await audit(tx, ctx, id, "ITEM_REMOVE", { articleNumber: item.product.articleNumber });
  });
  return getInvoice(ctx, id);
}

// ─────────────────────────────────────────────────────────────
// Abschließen, entscheiden, stornieren
// ─────────────────────────────────────────────────────────────

/**
 * Schließt die Erfassung ab: prüft die Rechnungssumme und gleicht gegen Bestellung und Lieferung ab.
 * Ohne Abweichung ist die Rechnung zur Zahlung freigegeben, sonst wartet sie auf eine zweite Person.
 */
export async function submitInvoice(ctx: InventoryContext, id: string, clock: Clock = {}): Promise<InvoiceView> {
  requirePermission(ctx, "purchase.order");
  const now = clock.now ?? new Date();
  const settings = await loadPurchasingSettings(ctx.organizationId);
  const tolerance = { percent: settings.invoicePriceTolerancePercent, amount: settings.invoicePriceToleranceAmount };
  await db.$transaction(async (tx) => {
    const head = await loadDraft(ctx, id, tx);
    // Zeilensperre auf die Bestellung: gleichzeitige Rechnungen zur selben Bestellung nacheinander abgleichen
    await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${head.purchaseOrderId}::uuid FOR UPDATE`;
    const r = await loadDraft(ctx, id, tx);
    if (!r.items.length) throw new ValidationError("Die Rechnung hat keine Positionen.", { _form: ["Bitte mindestens eine Position erfassen."] });
    if (r.printedGrossTotal === null) throw new ValidationError("Bitte den Rechnungsbetrag brutto laut Beleg angeben.", { printedGrossTotal: ["Pflicht zum Abschließen."] });
    const m = matchRow(r, await orderLines(tx, r.purchaseOrderId, r.id), tolerance);
    if (!m.totalMatches) {
      throw new ValidationError(
        `Der Rechnungsbetrag ${fmt(r.printedGrossTotal.toFixed(2))} weicht um ${fmt(m.totalDifference!)} von der Summe der Positionen (${fmt(m.gross)}) ab. Bitte Positionen, Fracht oder Betrag prüfen (Rundungstoleranz ${fmt(TOTAL_TOLERANCE)}).`,
        { printedGrossTotal: ["Stimmt nicht mit den Positionen überein."] },
      );
    }
    const clean = m.deviations.length === 0;
    const u = await tx.supplierInvoice.updateMany({
      where: { id, status: "DRAFT" },
      data: {
        status: clean ? "APPROVED" : "PENDING_APPROVAL",
        netTotal: m.net,
        taxTotal: m.tax,
        grossTotal: m.gross,
        deviationAmount: m.deviationAmount,
        deviations: m.deviations as unknown as Prisma.InputJsonValue,
        submittedAt: now,
        submittedById: ctx.userId,
        submittedByName: ctx.userName,
        ...(clean ? { decidedAt: now, decidedById: null, decidedByName: "automatisch (ohne Abweichung)", decisionComment: null } : { decidedAt: null, decidedById: null, decidedByName: null, decisionComment: null }),
        version: { increment: 1 },
      },
    });
    if (u.count === 0) throw new ConflictError("Die Rechnung wurde zwischenzeitlich abgeschlossen. Bitte neu laden.");
    await audit(tx, ctx, id, "SUBMIT", { gross: m.gross, deviations: m.deviations.length, deviationAmount: m.deviationAmount, approved: clean });
  });
  return getInvoice(ctx, id);
}

const fmt = (v: string) => Number(v).toLocaleString("de-DE", { style: "currency", currency: "EUR" });

/** Freigabe trotz Abweichung (mit Begründung) oder Beanstandung beim Lieferanten – Vier-Augen-Prinzip */
export async function decideInvoice(ctx: InventoryContext, id: string, input: unknown, clock: Clock = {}): Promise<InvoiceView> {
  requirePermission(ctx, "purchase.approve");
  const now = clock.now ?? new Date();
  const v = parse(invoiceDecisionSchema, input);
  const r = await loadRow(ctx.organizationId, id);
  if (r.status !== "PENDING_APPROVAL") throw new ConflictError("Über diese Rechnung wurde bereits entschieden.", { status: r.status });
  if (r.submittedById === ctx.userId) throw new ForbiddenError("Vier-Augen-Prinzip: Über Abweichungen einer selbst abgeschlossenen Rechnung entscheidet eine zweite Person.");
  await db.$transaction(async (tx) => {
    const u = await tx.supplierInvoice.updateMany({
      where: { id, status: "PENDING_APPROVAL" },
      data: { status: v.decision === "APPROVE" ? "APPROVED" : "DISPUTED", decidedAt: now, decidedById: ctx.userId, decidedByName: ctx.userName, decisionComment: v.comment, version: { increment: 1 } },
    });
    if (u.count === 0) throw new ConflictError("Über diese Rechnung wurde bereits entschieden.");
    await audit(tx, ctx, id, v.decision === "APPROVE" ? "APPROVE" : "DISPUTE", { comment: v.comment, deviationAmount: r.deviationAmount?.toFixed(2) ?? null });
  });
  return getInvoice(ctx, id);
}

/** Zurück in die Erfassung: wartende Rechnung korrigieren oder beanstandete nach Korrektur des Lieferanten */
export async function reopenInvoice(ctx: InventoryContext, id: string): Promise<InvoiceView> {
  requirePermission(ctx, "purchase.order");
  const r = await loadRow(ctx.organizationId, id);
  if (r.status !== "PENDING_APPROVAL" && r.status !== "DISPUTED") throw new ConflictError("Nur Rechnungen, die auf Freigabe warten oder beanstandet sind, können wieder bearbeitet werden.");
  await db.$transaction(async (tx) => {
    const u = await tx.supplierInvoice.updateMany({
      where: { id, status: r.status },
      data: { status: "DRAFT", netTotal: null, taxTotal: null, grossTotal: null, deviationAmount: null, deviations: [], submittedAt: null, submittedById: null, submittedByName: null, decidedAt: null, decidedById: null, decidedByName: null, version: { increment: 1 } },
    });
    if (u.count === 0) throw new ConflictError("Die Rechnung wurde zwischenzeitlich geändert. Bitte neu laden.");
    await audit(tx, ctx, id, "REOPEN", { from: r.status, comment: r.decisionComment });
  });
  return getInvoice(ctx, id);
}

export async function cancelInvoice(ctx: InventoryContext, id: string, input: unknown, clock: Clock = {}): Promise<InvoiceView> {
  requirePermission(ctx, "purchase.order");
  const now = clock.now ?? new Date();
  const v = parse(invoiceCancelSchema, input);
  const r = await loadRow(ctx.organizationId, id);
  if (r.status === "APPROVED") throw new ConflictError("Eine freigegebene Rechnung kann nicht storniert werden. Bitte eine Gutschrift des Lieferanten erfassen.");
  if (r.status === "CANCELLED") throw new ConflictError("Die Rechnung ist bereits storniert.");
  await db.$transaction(async (tx) => {
    const u = await tx.supplierInvoice.updateMany({ where: { id, status: r.status }, data: { status: "CANCELLED", cancelledAt: now, cancelledByName: ctx.userName, cancelReason: v.reason, version: { increment: 1 } } });
    if (u.count === 0) throw new ConflictError("Die Rechnung wurde zwischenzeitlich geändert. Bitte neu laden.");
    await audit(tx, ctx, id, "CANCEL", { reason: v.reason, from: r.status });
  });
  return getInvoice(ctx, id);
}
