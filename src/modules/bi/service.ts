import Decimal from "decimal.js";
import { z } from "zod";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { NotFoundError, ValidationError } from "@/server/errors";
import { parse, type InventoryContext } from "@/modules/inventory/context";
import { costBasis, pricingProductInclude, supplierCosts } from "@/modules/pricing/data";
import { breakdown, findKpi, KPIS, trend, type BreakdownRow, type Dim, type Fact, type KpiDef, type Source, type TrendPoint, type Unit } from "./catalog";

/**
 * Business Intelligence: lädt die Fakten je Quelle aus den Bewegungsdaten und rechnet die Kennzahlen
 * des Katalogs für Zeitraum, Markt und Warengruppe, mit Vorperiode und Drill-down.
 */

const ZERO = new Decimal(0);
const DAY = 86_400_000;
const c2 = (v: Decimal) => v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

// ─────────────────────────────────────────────────────────────
// Filter und Zeit
// ─────────────────────────────────────────────────────────────

export const berlinDay = (at: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** Beginn eines Kalendertags in Europe/Berlin als UTC-Zeitpunkt */
export function berlinStart(day: string): Date {
  const guess = Date.parse(`${day}T00:00:00Z`);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Berlin", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(guess));
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const local = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return new Date(guess - (local - guess));
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Bitte ein Datum im Format JJJJ-MM-TT angeben.");
const optUuid = z.preprocess((v) => (v === "" || v === undefined ? null : v), z.uuid({ error: "Unbekannte Auswahl." }).nullable());
export const biFilterSchema = z
  .object({ from: day.optional(), to: day.optional(), storeId: optUuid.default(null), categoryId: optUuid.default(null) })
  .transform((v, ctx) => {
    const to = v.to ?? berlinDay(new Date());
    const from = v.from ?? addDays(to, -29);
    if (from > to) ctx.addIssue({ code: "custom", message: "Das Enddatum liegt vor dem Startdatum.", path: ["to"] });
    if (Date.parse(to) - Date.parse(from) > 3 * 366 * DAY) ctx.addIssue({ code: "custom", message: "Höchstens drei Jahre auf einmal auswerten.", path: ["from"] });
    return { from, to, storeId: v.storeId, categoryId: v.categoryId };
  });
export type BiFilter = z.infer<typeof biFilterSchema>;
const daysOf = (f: { from: string; to: string }) => Math.round((Date.parse(`${f.to}T00:00:00Z`) - Date.parse(`${f.from}T00:00:00Z`)) / DAY) + 1;
/** Vorperiode: gleich lang, direkt davor */
export const previousPeriod = (f: BiFilter): BiFilter => ({ ...f, from: addDays(f.from, -daysOf(f)), to: addDays(f.from, -1) });

// ─────────────────────────────────────────────────────────────
// Stammdaten-Dimensionen
// ─────────────────────────────────────────────────────────────

type Dims = {
  store: (id: string | null | undefined) => Dim | null;
  category: (categoryId: string | null | undefined) => Dim | null;
  product: (p: { id: string; articleNumber: string; name: string }) => Dim;
  locationStore: Map<string, string>;
  categories: Dim[];
  stores: Dim[];
};

async function loadDims(organizationId: string): Promise<Dims> {
  const [stores, categories, locations] = await Promise.all([
    db.store.findMany({ where: { organizationId }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true } }),
    db.productCategory.findMany({ where: { organizationId }, select: { id: true, code: true, name: true, path: true, level: true } }),
    db.warehouseLocation.findMany({ where: { warehouse: { store: { organizationId } } }, select: { id: true, warehouse: { select: { storeId: true } } } }),
  ]);
  const storeDims = new Map(stores.map((s) => [s.id, { id: s.id, label: `${s.code} ${s.name}` }]));
  const tops = categories.filter((c) => c.level === 0 || !c.path.includes("/"));
  const topByCode = new Map(tops.map((c) => [c.code, { id: c.id, label: `${c.code} ${c.name}` }]));
  const topOf = new Map(categories.map((c) => [c.id, topByCode.get(c.path.split("/")[0]!) ?? null]));
  return {
    store: (id) => (id ? storeDims.get(id) ?? null : null),
    category: (id) => (id ? topOf.get(id) ?? null : null),
    product: (p) => ({ id: p.id, label: `${p.articleNumber} ${p.name}`, href: `/products/${p.id}` }),
    locationStore: new Map(locations.map((l) => [l.id, l.warehouse.storeId])),
    categories: [...topByCode.values()].sort((a, b) => a.label.localeCompare(b.label, "de", { numeric: true })),
    stores: [...storeDims.values()],
  };
}

/** Heutiger Einstand (netto/netto) je Artikel aus dem Hauptlieferanten; null = unbekannt */
async function loadCosts(organizationId: string, productIds: string[]): Promise<Map<string, Decimal | null>> {
  const ids = [...new Set(productIds)];
  const out = new Map<string, Decimal | null>();
  for (let i = 0; i < ids.length; i += 1000) {
    const products = await db.product.findMany({ where: { organizationId, id: { in: ids.slice(i, i + 1000) } }, include: pricingProductInclude });
    for (const p of products) {
      const cost = costBasis(supplierCosts(p))?.cost?.netNetCost ?? null;
      out.set(p.id, cost ? new Decimal(cost) : null);
    }
  }
  return out;
}

// ─────────────────────────────────────────────────────────────
// Fakten je Quelle
// ─────────────────────────────────────────────────────────────

type Range = { start: Date; end: Date; days: number };
const rangeOf = (f: BiFilter): Range => ({ start: berlinStart(f.from), end: berlinStart(addDays(f.to, 1)), days: daysOf(f) });
const productSelect = { id: true, articleNumber: true, name: true, categoryId: true } as const;

async function salesFacts(orgId: string, r: Range, dims: Dims): Promise<Fact[]> {
  const lines = await db.posReceiptLine.findMany({
    where: { receipt: { organizationId: orgId, status: "COMPLETED", kind: "SALE", completedAt: { gte: r.start, lt: r.end } } },
    select: { kind: true, quantity: true, gross: true, taxRatePercent: true, productId: true, product: { select: productSelect }, receipt: { select: { id: true, number: true, completedAt: true, register: { select: { storeId: true } } } } },
  });
  const costs = await loadCosts(orgId, lines.filter((l) => l.kind === "PRODUCT" && l.productId).map((l) => l.productId!));
  return lines.map((l) => {
    const gross = new Decimal(l.gross.toString());
    const net = c2(gross.div(new Decimal(1).plus(new Decimal(l.taxRatePercent.toString()).div(100))));
    return {
      date: l.receipt.completedAt,
      store: dims.store(l.receipt.register.storeId),
      category: l.product ? dims.category(l.product.categoryId) : null,
      item: l.product ? dims.product(l.product) : null,
      record: { id: l.receipt.id, label: l.receipt.number, href: `/pos/receipts/${l.receipt.id}` },
      kind: l.kind,
      m: { gross, net, qty: new Decimal(l.quantity.toString()), cost: l.productId ? costs.get(l.productId) ?? null : null },
    };
  });
}

async function stockFacts(orgId: string, dims: Dims, storeId: string | null): Promise<Fact[]> {
  const balances = await db.stockBalance.findMany({ where: { organizationId: orgId, quantity: { not: 0 } }, select: { quantity: true, bucket: true, locationId: true, product: { select: { ...productSelect, minStock: true, status: true } } } });
  const costs = await loadCosts(orgId, balances.map((b) => b.product.id));
  const facts: Fact[] = balances.map((b) => {
    const item = dims.product(b.product);
    return { date: null, store: dims.store(dims.locationStore.get(b.locationId)), category: dims.category(b.product.categoryId), item, record: item, kind: "STOCK", m: { qty: new Decimal(b.quantity.toString()), cost: costs.get(b.product.id) ?? null } };
  });
  // Mindestbestand: je Artikel eine Grundzeile (frei 0) und der freie Bestand je Lagerplatz
  const withMin = await db.product.findMany({ where: { organizationId: orgId, status: { in: ["ACTIVE", "PHASE_OUT"] }, minStock: { gt: 0 } }, select: { ...productSelect, minStock: true } });
  const minOf = new Map(withMin.map((p) => [p.id, new Decimal(p.minStock!.toString())]));
  const storeDim = dims.store(storeId);
  for (const p of withMin) {
    const item = dims.product(p);
    facts.push({ date: null, store: storeDim, category: dims.category(p.categoryId), item, record: item, kind: "MIN_CHECK", m: { min: minOf.get(p.id)!, free: ZERO } });
  }
  for (const b of balances) {
    const min = minOf.get(b.product.id);
    if (!min || b.bucket !== "UNRESTRICTED") continue;
    const item = dims.product(b.product);
    facts.push({ date: null, store: dims.store(dims.locationStore.get(b.locationId)), category: dims.category(b.product.categoryId), item, record: item, kind: "MIN_CHECK", m: { min, free: new Decimal(b.quantity.toString()) } });
  }
  return facts;
}

const POSTING_LABELS: Record<string, string> = { SALE: "Verkauf", WRITE_OFF: "Abschrift", BREAKAGE: "Bruch", THEFT: "Diebstahl/Schwund" };

async function moveFacts(orgId: string, r: Range, dims: Dims): Promise<Fact[]> {
  const moves = await db.stockMovement.findMany({
    where: { organizationId: orgId, postedAt: { gte: r.start, lt: r.end }, quantity: { lt: 0 }, posting: { type: { in: ["SALE", "WRITE_OFF", "BREAKAGE", "THEFT"] } } },
    select: { quantity: true, postedAt: true, locationId: true, posting: { select: { id: true, type: true } }, product: { select: productSelect } },
  });
  const costs = await loadCosts(orgId, moves.map((m) => m.product.id));
  return moves.map((m) => ({
    date: m.postedAt,
    store: dims.store(dims.locationStore.get(m.locationId)),
    category: dims.category(m.product.categoryId),
    item: dims.product(m.product),
    record: { id: m.posting.id, label: `${POSTING_LABELS[m.posting.type] ?? m.posting.type} ${m.product.articleNumber}`, href: `/inventory/${m.product.id}` },
    kind: m.posting.type,
    m: { qty: new Decimal(m.quantity.toString()).neg(), cost: costs.get(m.product.id) ?? null },
  }));
}

async function purchaseFacts(orgId: string, r: Range, dims: Dims): Promise<Fact[]> {
  const items = await db.purchaseOrderItem.findMany({
    where: { order: { organizationId: orgId, orderedAt: { gte: r.start, lt: r.end }, status: { not: "CANCELLED" } } },
    select: { quantity: true, unitPrice: true, product: { select: productSelect }, order: { select: { id: true, number: true, orderedAt: true, deliveryLocationId: true, supplier: { select: { id: true, supplierNumber: true, name: true } } } } },
  });
  return items.map((i) => ({
    date: i.order.orderedAt,
    store: dims.store(dims.locationStore.get(i.order.deliveryLocationId)),
    category: dims.category(i.product.categoryId),
    item: { id: i.order.supplier.id, label: `${i.order.supplier.supplierNumber} ${i.order.supplier.name}`, href: `/suppliers/${i.order.supplier.id}` },
    record: { id: i.order.id, label: i.order.number, href: `/purchasing/${i.order.id}` },
    kind: "PO_ITEM",
    m: { value: c2(new Decimal(i.quantity.toString()).times(i.unitPrice.toString())) },
  }));
}

async function deliveryFacts(orgId: string, r: Range, dims: Dims): Promise<Fact[]> {
  const orders = await db.purchaseOrder.findMany({
    where: { organizationId: orgId, status: { not: "CANCELLED" }, OR: [{ confirmedDeliveryDate: { not: null } }, { expectedDeliveryDate: { not: null } }], goodsReceipts: { some: { status: "POSTED" } } },
    select: { id: true, number: true, deliveryLocationId: true, expectedDeliveryDate: true, confirmedDeliveryDate: true, supplier: { select: { id: true, supplierNumber: true, name: true } }, goodsReceipts: { where: { status: "POSTED" }, select: { postedAt: true }, orderBy: { postedAt: "asc" }, take: 1 } },
  });
  const facts: Fact[] = [];
  for (const o of orders) {
    const first = o.goodsReceipts[0]?.postedAt;
    if (!first || first < r.start || first >= r.end) continue;
    const due = (o.confirmedDeliveryDate ?? o.expectedDeliveryDate)!.toISOString().slice(0, 10);
    facts.push({
      date: first,
      store: dims.store(dims.locationStore.get(o.deliveryLocationId)),
      category: null,
      item: { id: o.supplier.id, label: `${o.supplier.supplierNumber} ${o.supplier.name}`, href: `/suppliers/${o.supplier.id}` },
      record: { id: o.id, label: `${o.number} (Termin ${due.split("-").reverse().join(".")}, geliefert ${berlinDay(first).split("-").reverse().join(".")})`, href: `/purchasing/${o.id}` },
      kind: "DELIVERY",
      m: { onTime: berlinDay(first) <= due ? new Decimal(1) : ZERO },
    });
  }
  return facts;
}

async function orderFacts(orgId: string, dims: Dims): Promise<Fact[]> {
  const orders = await db.customerOrder.findMany({
    where: { organizationId: orgId, status: { in: ["CONFIRMED", "READY", "PARTIALLY_DELIVERED"] } },
    select: { id: true, number: true, createdAt: true, storeId: true, customer: { select: { id: true, customerNumber: true, name: true } } },
  });
  return orders.map((o) => ({
    date: null,
    store: dims.store(o.storeId),
    category: null,
    item: { id: o.customer.id, label: `${o.customer.customerNumber} ${o.customer.name}`, href: `/customers/${o.customer.id}` },
    record: { id: o.id, label: o.number, href: `/orders/${o.id}` },
    kind: "ORDER",
    m: {},
  }));
}

type FactSet = Partial<Record<Source, Fact[]>>;

async function loadFacts(orgId: string, f: BiFilter, sources: Set<Source>, dims: Dims): Promise<FactSet> {
  const r = rangeOf(f);
  const out: FactSet = {};
  const stock = sources.has("stock") || sources.has("moves") ? stockFacts(orgId, dims, f.storeId) : null;
  await Promise.all([
    sources.has("sales") && salesFacts(orgId, r, dims).then((x) => (out.sales = x)),
    sources.has("stock") && stock!.then((x) => (out.stock = x)),
    sources.has("moves") && Promise.all([moveFacts(orgId, r, dims), stock!]).then(([m, s]) => (out.moves = [...m, ...s.filter((x) => x.kind === "STOCK")])),
    sources.has("purchases") && purchaseFacts(orgId, r, dims).then((x) => (out.purchases = x)),
    sources.has("deliveries") && deliveryFacts(orgId, r, dims).then((x) => (out.deliveries = x)),
    sources.has("orders") && orderFacts(orgId, dims).then((x) => (out.orders = x)),
  ]);
  return out;
}

/** Fakten einer Kennzahl nach Filter (Markt immer, Warengruppe nur wo sinnvoll) */
function factsFor(kpi: KpiDef, set: FactSet, f: BiFilter): Fact[] {
  return (set[kpi.source] ?? []).filter((x) => (!kpi.filter || kpi.filter(x)) && (!f.storeId || x.store?.id === f.storeId) && (!f.categoryId || !kpi.byCategory || x.category?.id === f.categoryId));
}

// ─────────────────────────────────────────────────────────────
// Übersicht und Drill-down
// ─────────────────────────────────────────────────────────────

export type KpiCard = {
  key: string;
  group: string;
  label: string;
  unit: Unit;
  formula: string;
  better: "higher" | "lower" | null;
  period: boolean;
  value: string | null;
  previous: string | null;
  coverage: string | null;
  /** Filter Warengruppe greift nicht */
  ignoresCategory: boolean;
};
export type BiOverview = { filter: BiFilter; previous: BiFilter; stores: Dim[]; categories: Dim[]; kpis: KpiCard[] };

function card(kpi: KpiDef, facts: Fact[], prevFacts: Fact[] | null, f: BiFilter, days: number): KpiCard {
  return {
    key: kpi.key,
    group: kpi.group,
    label: kpi.label,
    unit: kpi.unit,
    formula: kpi.formula,
    better: kpi.better,
    period: kpi.period,
    value: kpi.value(facts, { days })?.toString() ?? null,
    previous: prevFacts ? kpi.value(prevFacts, { days })?.toString() ?? null : null,
    coverage: kpi.coverage?.(facts)?.text ?? null,
    ignoresCategory: Boolean(f.categoryId) && !kpi.byCategory,
  };
}

/** Markt und Warengruppe müssen zum Mandanten gehören; ausgewertet wird je Hauptwarengruppe. */
function checkFilter(f: BiFilter, dims: Dims): void {
  if (f.storeId && !dims.store(f.storeId)) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { storeId: ["Unbekannter Markt."] });
  if (f.categoryId && !dims.categories.some((c) => c.id === f.categoryId)) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { categoryId: ["Bitte eine Hauptwarengruppe wählen."] });
}

export async function biOverview(ctx: InventoryContext, input: unknown = {}): Promise<BiOverview> {
  requirePermission(ctx, "report.read");
  const f = parse(biFilterSchema, input);
  const prev = previousPeriod(f);
  const dims = await loadDims(ctx.organizationId);
  checkFilter(f, dims);
  const sources = new Set(KPIS.map((k) => k.source));
  const periodSources = new Set(KPIS.filter((k) => k.period).map((k) => k.source));
  const [cur, old] = await Promise.all([loadFacts(ctx.organizationId, f, sources, dims), loadFacts(ctx.organizationId, prev, periodSources, dims)]);
  const days = daysOf(f);
  return {
    filter: f,
    previous: prev,
    stores: dims.stores,
    categories: dims.categories,
    kpis: KPIS.map((k) => card(k, factsFor(k, cur, f), k.period ? factsFor(k, old, prev) : null, f, days)),
  };
}

export type RecordRow = { id: string; label: string; href?: string; date: string | null; value: string | null };
export type KpiDetail = {
  card: KpiCard;
  sources: string[];
  notes: string[];
  itemLabel: string;
  filter: BiFilter;
  stores: Dim[];
  categories: Dim[];
  trend: { by: "week" | "month"; points: TrendPoint[] } | null;
  byCategory: BreakdownRow[] | null;
  byStore: BreakdownRow[];
  byItem: BreakdownRow[];
  records: RecordRow[];
  recordCount: number;
};

export async function biDetail(ctx: InventoryContext, key: string, input: unknown = {}): Promise<KpiDetail> {
  requirePermission(ctx, "report.read");
  const kpi = findKpi(key);
  if (!kpi) throw new NotFoundError("Kennzahl nicht gefunden.");
  const f = parse(biFilterSchema, input);
  const prev = previousPeriod(f);
  const dims = await loadDims(ctx.organizationId);
  checkFilter(f, dims);
  const [cur, old] = await Promise.all([loadFacts(ctx.organizationId, f, new Set([kpi.source]), dims), kpi.period ? loadFacts(ctx.organizationId, prev, new Set([kpi.source]), dims) : Promise.resolve(null)]);
  const facts = factsFor(kpi, cur, f);
  const days = daysOf(f);

  // Belege: Wert je Beleg mit derselben Rechenvorschrift (bei Stichtagskennzahlen je Artikel)
  const byRecord = new Map<string, { d: Dim; date: Date | null; facts: Fact[] }>();
  for (const x of facts) {
    const g = byRecord.get(x.record.id) ?? { d: x.record, date: x.date, facts: [] };
    g.facts.push(x);
    if (x.date && (!g.date || x.date > g.date)) g.date = x.date;
    byRecord.set(x.record.id, g);
  }
  const records = [...byRecord.values()]
    .map((g) => ({ id: g.d.id, label: g.d.label, href: g.d.href, date: g.date ? g.date.toISOString() : null, value: kpi.value(g.facts, { days })?.toString() ?? null }))
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || Number(b.value ?? 0) - Number(a.value ?? 0));

  return {
    card: card(kpi, facts, old ? factsFor(kpi, old, prev) : null, f, days),
    sources: kpi.sources,
    notes: kpi.notes,
    itemLabel: kpi.itemLabel,
    filter: f,
    stores: dims.stores,
    categories: dims.categories,
    trend: kpi.period ? trend(kpi, facts, f.from, f.to) : null,
    byCategory: kpi.byCategory ? breakdown(kpi, facts, (x) => x.category, days) : null,
    byStore: kpi.key === "below-min" ? [] : breakdown(kpi, facts, (x) => x.store, days),
    byItem: breakdown(kpi, facts, (x) => x.item, days, 25),
    records: records.slice(0, 100),
    recordCount: records.length,
  };
}

export { KPIS };
