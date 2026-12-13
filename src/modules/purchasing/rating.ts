import { z } from "zod";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { NotFoundError } from "@/server/errors";
import { isUuid, parse, type InventoryContext } from "@/modules/inventory/context";
import { addDays, berlinDay, berlinStart } from "@/modules/bi/service";
import { CRITERIA, factsBetween, monthlyTrend, QUALITY_RETURN_REASONS, rateSupplier, type Rating, type RatingFacts } from "./rating-calc";

/**
 * Lieferantenbewertung (B-SUP-04): lädt Bestellungen, Wareneingänge, Mängelretouren und abgeschlossene
 * Rechnungen je Lieferant und bewertet sie mit `rateSupplier`. Nur lesend; es wird nichts gespeichert,
 * die Bewertung ergibt sich jederzeit nachvollziehbar aus den Belegen.
 */

const DAY = 86_400_000;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Bitte ein Datum im Format JJJJ-MM-TT angeben.");
export const ratingFilterSchema = z
  .object({ from: day.optional(), to: day.optional() })
  .transform((v, ctx) => {
    const to = v.to ?? berlinDay(new Date());
    const from = v.from ?? `${Number(to.slice(0, 4)) - 1}-${to.slice(5, 7)}-01`;
    if (from > to) ctx.addIssue({ code: "custom", message: "Das Enddatum liegt vor dem Startdatum.", path: ["to"] });
    if (Date.parse(to) - Date.parse(from) > 3 * 366 * DAY) ctx.addIssue({ code: "custom", message: "Höchstens drei Jahre auf einmal auswerten.", path: ["from"] });
    return { from, to };
  });
export type RatingFilter = z.infer<typeof ratingFilterSchema>;

type SupplierRef = { id: string; supplierNumber: string; name: string; isActive: boolean };
const empty = (): RatingFacts => ({ deliveries: [], receiptLines: [], returnLines: [], invoices: [] });

async function loadFacts(organizationId: string, from: string, to: string, supplierId?: string): Promise<Map<string, RatingFacts>> {
  const start = berlinStart(from);
  const end = berlinStart(addDays(to, 1));
  const sup = supplierId ? { supplierId } : {};
  const [orders, receipts, returns, invoices] = await Promise.all([
    db.purchaseOrder.findMany({
      where: { organizationId, ...sup, status: { not: "CANCELLED" }, OR: [{ confirmedDeliveryDate: { not: null } }, { expectedDeliveryDate: { not: null } }], goodsReceipts: { some: { status: "POSTED", postedAt: { gte: start, lt: end } } } },
      select: { id: true, number: true, supplierId: true, expectedDeliveryDate: true, confirmedDeliveryDate: true, goodsReceipts: { where: { status: "POSTED" }, select: { postedAt: true }, orderBy: { postedAt: "asc" }, take: 1 } },
    }),
    db.goodsReceipt.findMany({
      where: { organizationId, ...sup, status: "POSTED", postedAt: { gte: start, lt: end } },
      select: { id: true, number: true, supplierId: true, postedAt: true, items: { select: { expectedQuantity: true, receivedQuantity: true, damagedQuantity: true, rejected: true, isUnexpected: true, product: { select: { articleNumber: true, name: true } } } } },
    }),
    db.supplierReturn.findMany({
      where: { organizationId, ...sup, status: { in: ["SHIPPED", "CREDITED"] }, shippedAt: { gte: start, lt: end } },
      select: { id: true, number: true, supplierId: true, shippedAt: true, items: { where: { reason: { in: [...QUALITY_RETURN_REASONS] } }, select: { quantity: true, reason: true, product: { select: { articleNumber: true, name: true } } } } },
    }),
    db.supplierInvoice.findMany({
      where: { organizationId, ...sup, status: { in: ["PENDING_APPROVAL", "APPROVED", "DISPUTED"] }, submittedAt: { gte: start, lt: end } },
      select: { id: true, number: true, supplierId: true, supplierInvoiceNumber: true, submittedAt: true, deviations: true, deviationAmount: true },
    }),
  ]);
  const map = new Map<string, RatingFacts>();
  const of = (id: string) => map.get(id) ?? (map.set(id, empty()), map.get(id)!);
  for (const o of orders) {
    const first = o.goodsReceipts[0]?.postedAt;
    if (!first || first < start || first >= end) continue;
    of(o.supplierId).deliveries.push({ orderId: o.id, orderNumber: o.number, dueDay: (o.confirmedDeliveryDate ?? o.expectedDeliveryDate)!.toISOString().slice(0, 10), firstReceiptDay: berlinDay(first) });
  }
  for (const r of receipts) {
    const d = berlinDay(r.postedAt!);
    for (const i of r.items) {
      of(r.supplierId).receiptLines.push({
        receiptId: r.id,
        receiptNumber: r.number,
        day: d,
        articleNumber: i.product.articleNumber,
        name: i.product.name,
        expected: i.expectedQuantity?.toString() ?? null,
        received: i.receivedQuantity.toString(),
        damaged: i.damagedQuantity.toString(),
        rejected: i.rejected,
        unexpected: i.isUnexpected,
      });
    }
  }
  for (const r of returns) {
    for (const i of r.items) {
      of(r.supplierId).returnLines.push({ returnId: r.id, returnNumber: r.number, day: berlinDay(r.shippedAt!), articleNumber: i.product.articleNumber, name: i.product.name, quantity: i.quantity.toString(), reason: i.reason });
    }
  }
  for (const i of invoices) {
    of(i.supplierId).invoices.push({
      invoiceId: i.id,
      number: i.number,
      supplierInvoiceNumber: i.supplierInvoiceNumber,
      day: berlinDay(i.submittedAt!),
      deviationCount: Array.isArray(i.deviations) ? i.deviations.length : 0,
      deviationAmount: i.deviationAmount?.toString() ?? "0",
    });
  }
  return map;
}

export type RankingRow = { rank: number | null; supplier: SupplierRef; rating: Omit<Rating, "incidents"> & { incidentCount: number } };
export type Ranking = { filter: RatingFilter; criteria: typeof CRITERIA; rows: RankingRow[] };

/** Rangliste aller Lieferanten mit Belegen im Zeitraum; vorläufige Bewertungen (wenig Daten) stehen ohne Rang am Ende. */
export async function rankSuppliers(ctx: InventoryContext, input: unknown = {}): Promise<Ranking> {
  requirePermission(ctx, "purchase.read");
  const filter = parse(ratingFilterSchema, input);
  const [facts, suppliers] = await Promise.all([
    loadFacts(ctx.organizationId, filter.from, filter.to),
    db.supplier.findMany({ where: { organizationId: ctx.organizationId }, select: { id: true, supplierNumber: true, name: true, isActive: true } }),
  ]);
  const rows = suppliers
    .filter((s) => facts.has(s.id))
    .map((s) => {
      const { incidents, ...rating } = rateSupplier(facts.get(s.id)!);
      return { rank: null as number | null, supplier: s, rating: { ...rating, incidentCount: incidents.length } };
    })
    .sort((a, b) =>
      Number(a.rating.provisional) - Number(b.rating.provisional)
      || Number(b.rating.score ?? -1) - Number(a.rating.score ?? -1)
      || a.supplier.supplierNumber.localeCompare(b.supplier.supplierNumber, "de", { numeric: true }));
  let rank = 0;
  for (const r of rows) if (!r.rating.provisional && r.rating.score !== null) r.rank = ++rank;
  return { filter, criteria: CRITERIA, rows };
}

export type SupplierRatingDetail = {
  filter: RatingFilter;
  criteria: typeof CRITERIA;
  supplier: SupplierRef;
  rating: Rating;
  trend: { month: string; score: string | null; documents: number }[];
};

/** Bewertung eines Lieferanten im Zeitraum mit allen Auffälligkeiten und dem Verlauf der letzten zwölf Monate bis zum Enddatum */
export async function supplierRating(ctx: InventoryContext, supplierId: string, input: unknown = {}): Promise<SupplierRatingDetail> {
  requirePermission(ctx, "purchase.read");
  const filter = parse(ratingFilterSchema, input);
  const supplier = isUuid(supplierId)
    ? await db.supplier.findFirst({ where: { id: supplierId, organizationId: ctx.organizationId }, select: { id: true, supplierNumber: true, name: true, isActive: true } })
    : null;
  if (!supplier) throw new NotFoundError("Lieferant nicht gefunden.");
  const trend = monthlyTrend(empty(), filter.to, 12);
  const trendFrom = `${trend[0]!.month}-01`;
  const facts = (await loadFacts(ctx.organizationId, trendFrom < filter.from ? trendFrom : filter.from, filter.to, supplier.id)).get(supplier.id) ?? empty();
  return {
    filter,
    criteria: CRITERIA,
    supplier,
    rating: rateSupplier(factsBetween(facts, filter.from, filter.to)),
    trend: monthlyTrend(facts, filter.to, 12),
  };
}
