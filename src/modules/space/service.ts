import Decimal from "decimal.js";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { ConflictError, NotFoundError, ValidationError } from "@/server/errors";
import { actorOf, isUuid, parse, type Clock, type InventoryContext } from "@/modules/inventory/context";
import type { Actor } from "@/modules/inventory/ledger";
import { loadPriceLists, resolvePrices } from "@/modules/pricing/data";
import { capacity, facingAdvice, footprint, insideFloor, overlaps, reachDays, revenuePerMeter, shelfUsage, suggestedFacings } from "./calc";
import { SPACE_RULES, type Advice, type FixtureType } from "./labels";
import { fixtureCreateSchema, fixtureUpdateSchema, floorSchema, placementCreateSchema, placementUpdateSchema, spaceQuerySchema } from "./schema";

/**
 * Flächenmanagement: Regale mit Lage im 2D-Marktplan, Regalböden und Platzierungen (Facings).
 *
 * Bewertung: Absatz der letzten 90 Tage im Markt (Verkäufe abzüglich Kundenretouren aus dem
 * Bestandsbuch, Lagerplätze des Marktes) gegen die Regalkapazität (Facings × Stück je Facing) aller
 * Platzierungen des Artikels im Markt. Reicht die Kapazität kürzer als 3 Tage, sind es zu wenige
 * Facings; länger als 60 Tage bei mehr als einem Facing zu viele. Umsatz je Regalmeter = Absatz ×
 * heutiger Verkaufspreis, bei mehreren Platzierungen nach Facings aufgeteilt (Annahme A38).
 */

type Tx = Prisma.TransactionClient;
const DAY = 86_400_000;
const SALES_FILTER = Prisma.sql`(p.type IN ('SALE', 'CUSTOMER_RETURN') OR (p.type = 'REVERSAL' AND o.type IN ('SALE', 'CUSTOMER_RETURN')))`;
const NOT_PLACEABLE = ["DELISTED"];

const audit = (tx: Tx | typeof db, organizationId: string, actor: Actor, entityType: string, id: string, action: string, changes: Record<string, unknown> = {}) =>
  tx.auditLog.create({ data: { organizationId, entityType, entityId: id, action, changes: changes as Prisma.InputJsonValue, userId: actor.userId, userName: actor.userName } });

// ─────────────────────────────────────────────────────────────
// Kennzahlen
// ─────────────────────────────────────────────────────────────

/** Absatz je Artikel in einem Markt im Zeitraum (Abgang positiv) */
async function storeSales(organizationId: string, storeId: string, from: Date, to: Date) {
  const rows = await db.$queryRaw<{ product_id: string; sold: Prisma.Decimal }[]>`
    SELECT m.product_id::text AS product_id, -sum(m.quantity) AS sold
    FROM stock_movements m
    JOIN stock_postings p ON p.id = m.posting_id
    LEFT JOIN stock_postings o ON o.id = p.reversal_of_id
    JOIN warehouse_locations l ON l.id = m.location_id
    JOIN warehouses w ON w.id = l.warehouse_id
    WHERE m.organization_id = ${organizationId}::uuid AND w.store_id = ${storeId}::uuid AND m.posted_at > ${from} AND m.posted_at <= ${to} AND ${SALES_FILTER}
    GROUP BY 1`;
  return new Map(rows.map((r) => [r.product_id, Decimal.max(new Decimal(r.sold.toString()), 0)]));
}

async function storeFreeStock(organizationId: string, storeId: string, productIds: string[]) {
  if (!productIds.length) return new Map<string, Decimal>();
  const rows = await db.$queryRaw<{ product_id: string; q: Prisma.Decimal }[]>`
    SELECT b.product_id::text AS product_id, sum(b.quantity) AS q
    FROM stock_balances b JOIN warehouse_locations l ON l.id = b.location_id JOIN warehouses w ON w.id = l.warehouse_id
    WHERE b.organization_id = ${organizationId}::uuid AND w.store_id = ${storeId}::uuid AND b.bucket = 'UNRESTRICTED'
      AND b.product_id IN (${Prisma.join(productIds.map((p) => Prisma.sql`${p}::uuid`))})
    GROUP BY 1`;
  return new Map(rows.map((r) => [r.product_id, new Decimal(r.q.toString())]));
}

async function grossPrices(organizationId: string, storeId: string, productIds: string[], at: Date) {
  if (!productIds.length) return new Map<string, string | null>();
  const { central, lists } = await loadPriceLists(organizationId);
  const local = lists.find((l) => l.scope === "STORE" && l.storeId === storeId);
  const resolved = await resolvePrices(organizationId, productIds, at, { centralId: central.id, storeListId: local?.id ?? null });
  return new Map(productIds.map((id) => [id, resolved.get(id)?.effective?.grossPrice ?? null]));
}

const fixtureInclude = {
  category: true,
  location: true,
  placements: { include: { product: { include: { baseUnit: true } } }, orderBy: [{ shelfNo: "desc" }, { position: "asc" }, { createdAt: "asc" }] },
} satisfies Prisma.SpaceFixtureInclude;
type FixtureRow = Prisma.SpaceFixtureGetPayload<{ include: typeof fixtureInclude }>;

/** Kennzahlen je Artikel im Markt: Absatz/Tag, Gesamtkapazität, Facings, Umsatz */
async function productMetrics(organizationId: string, storeId: string, fixtures: FixtureRow[], now: Date) {
  const from = new Date(now.getTime() - SPACE_RULES.salesDays * DAY);
  const sales = await storeSales(organizationId, storeId, from, now);
  const placed = new Map<string, { capacity: number; facings: number; fixtures: Set<string> }>();
  for (const f of fixtures) {
    if (!f.isActive) continue;
    for (const p of f.placements) {
      const e = placed.get(p.productId) ?? { capacity: 0, facings: 0, fixtures: new Set<string>() };
      e.capacity += capacity(p.facings, p.unitsPerFacing);
      e.facings += p.facings;
      e.fixtures.add(f.code);
      placed.set(p.productId, e);
    }
  }
  const ids = [...new Set([...placed.keys(), ...sales.keys()])];
  const prices = await grossPrices(organizationId, storeId, ids, now);
  const metric = (productId: string) => {
    const sold = sales.get(productId) ?? new Decimal(0);
    const daily = sold.div(SPACE_RULES.salesDays);
    const price = prices.get(productId);
    return { sold, daily, revenue: price ? sold.mul(price) : new Decimal(0), placed: placed.get(productId) ?? null };
  };
  return { sales, placed, metric };
}

// ─────────────────────────────────────────────────────────────
// Übersicht mit Marktplan
// ─────────────────────────────────────────────────────────────

export type FixtureSummary = {
  id: string;
  code: string;
  name: string;
  type: FixtureType;
  categoryName: string | null;
  categoryCode: string | null;
  x: number;
  y: number;
  widthCm: number;
  depthCm: number;
  rotation: number;
  /** Grundriss im Plan nach Drehung */
  plan: { x: number; y: number; w: number; h: number };
  shelfCount: number;
  isActive: boolean;
  placements: number;
  facings: number;
  revenue: string;
  revenuePerMeter: string;
  warnings: number;
  overlapsWith: string[];
  outsideFloor: boolean;
};

export type SpaceIssue = { productId: string; articleNumber: string; name: string; advice: Advice; fixtures: string[]; facings: number; capacity: number; dailySales: string; reachDays: number | null; suggestedFacings: number | null };

export type SpaceOverview = {
  stores: { id: string; code: string; name: string }[];
  store: { id: string; code: string; name: string; floor: { widthCm: number; depthCm: number } | null };
  fixtures: FixtureSummary[];
  kpis: { fixtures: number; frontMeters: string; shelfMeters: string; placedProducts: number; facings: number; unplaced: number; issues: number; revenuePerMeter: string };
  issues: SpaceIssue[];
  unplaced: { productId: string; articleNumber: string; name: string; sold: string; revenue: string; freeStock: string }[];
  rules: typeof SPACE_RULES;
};

async function resolveStore(organizationId: string, storeId?: string | null) {
  const stores = await db.store.findMany({ where: { organizationId, isActive: true }, orderBy: { code: "asc" } });
  const store = (storeId && stores.find((s) => s.id === storeId)) || stores[0];
  if (!store) throw new NotFoundError("Es ist kein aktiver Markt angelegt.");
  return { stores, store };
}

export async function getSpaceOverview(ctx: InventoryContext, rawQuery: unknown = {}, clock: Clock = {}): Promise<SpaceOverview> {
  requirePermission(ctx, "space.read");
  const now = clock.now ?? new Date();
  const q = parse(spaceQuerySchema, rawQuery);
  const { stores, store } = await resolveStore(ctx.organizationId, q.storeId);
  const floor = store.floorWidthCm && store.floorDepthCm ? { widthCm: store.floorWidthCm, depthCm: store.floorDepthCm } : null;
  const fixtures = await db.spaceFixture.findMany({ where: { organizationId: ctx.organizationId, storeId: store.id }, include: fixtureInclude, orderBy: { code: "asc" } });
  const { sales, placed, metric } = await productMetrics(ctx.organizationId, store.id, fixtures, now);
  const active = fixtures.filter((f) => f.isActive);
  const pairs = overlaps(active);

  // Hinweise je Artikel (Gesamtkapazität im Markt)
  const issues: SpaceIssue[] = [];
  const productInfo = new Map(fixtures.flatMap((f) => f.placements.map((p) => [p.productId, p.product] as const)));
  for (const [productId, pl] of placed) {
    const p = productInfo.get(productId)!;
    const m = metric(productId);
    const advice = facingAdvice({ productStatus: p.status, dailySales: m.daily, capacity: pl.capacity, facings: pl.facings });
    if (!advice || advice === "NO_SALES") continue;
    const unitsPerFacing = Math.max(1, Math.round(pl.capacity / pl.facings));
    issues.push({
      productId,
      articleNumber: p.articleNumber,
      name: p.name,
      advice,
      fixtures: [...pl.fixtures],
      facings: pl.facings,
      capacity: pl.capacity,
      dailySales: m.daily.toFixed(2),
      reachDays: reachDays(pl.capacity, m.daily),
      suggestedFacings: advice === "NOT_SALEABLE" ? null : suggestedFacings(m.daily, unitsPerFacing),
    });
  }
  const order: Record<Advice, number> = { NOT_SALEABLE: 0, LOW: 1, HIGH: 2, NO_SALES: 3 };
  issues.sort((a, b) => order[a.advice] - order[b.advice] || (a.reachDays ?? 0) - (b.reachDays ?? 0));
  const issueIds = new Set(issues.map((i) => i.productId));

  // Verkaufte Artikel ohne Regalplatz
  const sellers = [...sales.entries()].filter(([id, q]) => q.gt(0) && !placed.has(id)).map(([id]) => id);
  const sellerProducts = await db.product.findMany({ where: { id: { in: sellers }, status: { in: ["ACTIVE", "PHASE_OUT"] } }, select: { id: true, articleNumber: true, name: true } });
  const free = await storeFreeStock(ctx.organizationId, store.id, sellerProducts.map((p) => p.id));
  const unplaced = sellerProducts
    .map((p) => {
      const m = metric(p.id);
      return { productId: p.id, articleNumber: p.articleNumber, name: p.name, sold: m.sold.toFixed(3), revenue: m.revenue.toFixed(2), freeStock: (free.get(p.id) ?? new Decimal(0)).toFixed(3) };
    })
    .sort((a, b) => Number(b.revenue) - Number(a.revenue) || Number(b.sold) - Number(a.sold));

  const summaries: FixtureSummary[] = fixtures.map((f) => {
    let revenue = new Decimal(0);
    for (const p of f.placements) {
      const m = metric(p.productId);
      const total = m.placed?.facings ?? p.facings;
      if (f.isActive && total > 0) revenue = revenue.plus(m.revenue.mul(p.facings).div(total));
    }
    return {
      id: f.id,
      code: f.code,
      name: f.name,
      type: f.type,
      categoryName: f.category?.name ?? null,
      categoryCode: f.category?.code ?? null,
      x: f.x,
      y: f.y,
      widthCm: f.widthCm,
      depthCm: f.depthCm,
      rotation: f.rotation,
      plan: footprint(f),
      shelfCount: f.shelfCount,
      isActive: f.isActive,
      placements: f.placements.length,
      facings: f.placements.reduce((s, p) => s + p.facings, 0),
      revenue: revenue.toFixed(2),
      revenuePerMeter: revenuePerMeter(revenue, f.widthCm),
      warnings: new Set(f.placements.filter((p) => issueIds.has(p.productId)).map((p) => p.productId)).size,
      overlapsWith: f.isActive ? pairs.filter((pr) => pr.includes(f.id)).map((pr) => fixtures.find((x) => x.id === (pr[0] === f.id ? pr[1] : pr[0]))!.code) : [],
      outsideFloor: f.isActive && !insideFloor(f, floor),
    };
  });
  const front = active.reduce((s, f) => s + f.widthCm, 0);
  const totalRevenue = summaries.filter((s) => s.isActive).reduce((s, f) => s.plus(f.revenue), new Decimal(0));
  return {
    stores: stores.map((s) => ({ id: s.id, code: s.code, name: s.name })),
    store: { id: store.id, code: store.code, name: store.name, floor },
    fixtures: summaries,
    kpis: {
      fixtures: active.length,
      frontMeters: (front / 100).toFixed(1),
      shelfMeters: (active.reduce((s, f) => s + f.widthCm * (f.type === "PALLET" || f.type === "OUTDOOR" ? 1 : f.shelfCount), 0) / 100).toFixed(1),
      placedProducts: placed.size,
      facings: [...placed.values()].reduce((s, p) => s + p.facings, 0),
      unplaced: unplaced.length,
      issues: issues.length,
      revenuePerMeter: revenuePerMeter(totalRevenue, front),
    },
    issues,
    unplaced: unplaced.slice(0, 100),
    rules: SPACE_RULES,
  };
}

// ─────────────────────────────────────────────────────────────
// Regal mit Böden und Platzierungen
// ─────────────────────────────────────────────────────────────

export type PlacementView = {
  id: string;
  productId: string;
  articleNumber: string;
  name: string;
  productStatus: string;
  unit: string;
  shelfNo: number;
  position: number;
  facings: number;
  unitsPerFacing: number;
  facingWidthCm: number | null;
  capacity: number;
  note: string | null;
  /** Artikel im ganzen Markt */
  dailySales: string;
  totalCapacity: number;
  reachDays: number | null;
  suggestedFacings: number | null;
  advice: Advice | null;
  freeStock: string;
  otherFixtures: string[];
};

export type FixtureView = Omit<FixtureSummary, "revenue" | "revenuePerMeter" | "warnings" | "overlapsWith" | "outsideFloor"> & {
  version: number;
  note: string | null;
  categoryId: string | null;
  locationId: string | null;
  locationCode: string | null;
  store: { id: string; code: string; name: string };
  shelves: { shelfNo: number; usage: ReturnType<typeof shelfUsage>; placements: PlacementView[] }[];
  history: { id: string; action: string; changes: Record<string, unknown>; userName: string | null; createdAt: string }[];
};

async function loadFixture(organizationId: string, id: string) {
  if (!isUuid(id)) throw new NotFoundError("Regal nicht gefunden.");
  const f = await db.spaceFixture.findFirst({ where: { id, organizationId }, include: { ...fixtureInclude, store: true } });
  if (!f) throw new NotFoundError("Regal nicht gefunden.");
  return f;
}

export async function getFixture(ctx: InventoryContext, id: string, clock: Clock = {}): Promise<FixtureView> {
  requirePermission(ctx, "space.read");
  const now = clock.now ?? new Date();
  const f = await loadFixture(ctx.organizationId, id);
  const all = await db.spaceFixture.findMany({ where: { organizationId: ctx.organizationId, storeId: f.storeId }, include: fixtureInclude });
  const { metric } = await productMetrics(ctx.organizationId, f.storeId, all, now);
  const free = await storeFreeStock(ctx.organizationId, f.storeId, f.placements.map((p) => p.productId));
  const others = (productId: string) => all.filter((x) => x.id !== f.id && x.isActive && x.placements.some((p) => p.productId === productId)).map((x) => x.code);
  const placements: PlacementView[] = f.placements.map((p) => {
    const m = metric(p.productId);
    const totalCapacity = m.placed?.capacity ?? capacity(p.facings, p.unitsPerFacing);
    const totalFacings = m.placed?.facings ?? p.facings;
    const advice = facingAdvice({ productStatus: p.product.status, dailySales: m.daily, capacity: totalCapacity, facings: totalFacings });
    // Vorschlag für diese Platzierung: Anteil am Absatz nach Facings
    const share = totalFacings > 0 ? m.daily.mul(p.facings).div(totalFacings) : m.daily;
    return {
      id: p.id,
      productId: p.productId,
      articleNumber: p.product.articleNumber,
      name: p.product.name,
      productStatus: p.product.status,
      unit: p.product.baseUnit.code,
      shelfNo: p.shelfNo,
      position: p.position,
      facings: p.facings,
      unitsPerFacing: p.unitsPerFacing,
      facingWidthCm: p.facingWidthCm,
      capacity: capacity(p.facings, p.unitsPerFacing),
      note: p.note,
      dailySales: m.daily.toFixed(2),
      totalCapacity,
      reachDays: reachDays(totalCapacity, m.daily),
      suggestedFacings: advice === "LOW" || advice === "HIGH" ? suggestedFacings(share, p.unitsPerFacing) : null,
      advice,
      freeStock: (free.get(p.productId) ?? new Decimal(0)).toFixed(3),
      otherFixtures: others(p.productId),
    };
  });
  const history = await db.auditLog.findMany({ where: { organizationId: ctx.organizationId, entityType: "SpaceFixture", entityId: f.id }, orderBy: { createdAt: "desc" }, take: 100 });
  const shelves = Array.from({ length: f.shelfCount }, (_, i) => f.shelfCount - i).map((shelfNo) => {
    const ps = placements.filter((p) => p.shelfNo === shelfNo);
    return { shelfNo, usage: shelfUsage(ps, f.widthCm), placements: ps };
  });
  return {
    id: f.id,
    code: f.code,
    name: f.name,
    type: f.type,
    categoryId: f.categoryId,
    categoryName: f.category?.name ?? null,
    categoryCode: f.category?.code ?? null,
    locationId: f.locationId,
    locationCode: f.location?.code ?? null,
    store: { id: f.store.id, code: f.store.code, name: f.store.name },
    x: f.x,
    y: f.y,
    widthCm: f.widthCm,
    depthCm: f.depthCm,
    rotation: f.rotation,
    plan: footprint(f),
    shelfCount: f.shelfCount,
    isActive: f.isActive,
    placements: f.placements.length,
    facings: f.placements.reduce((s, p) => s + p.facings, 0),
    version: f.version,
    note: f.note,
    shelves,
    history: history.map((h) => ({ id: h.id, action: h.action, changes: h.changes as Record<string, unknown>, userName: h.userName, createdAt: h.createdAt.toISOString() })),
  };
}

/** Auswahl für Formulare: Warengruppen und Lagerplätze des Marktes */
export async function fixtureFormOptions(ctx: InventoryContext, storeId: string) {
  requirePermission(ctx, "space.read");
  const [categories, locations] = await Promise.all([
    db.productCategory.findMany({ where: { organizationId: ctx.organizationId, isActive: true }, orderBy: { path: "asc" }, select: { id: true, code: true, name: true, level: true } }),
    db.warehouseLocation.findMany({ where: { isActive: true, warehouse: { storeId, isActive: true } }, orderBy: { code: "asc" }, select: { id: true, code: true } }),
  ]);
  return { categories, locations };
}

// ─────────────────────────────────────────────────────────────
// Pflege
// ─────────────────────────────────────────────────────────────

async function checkRefs(organizationId: string, storeId: string, v: { categoryId: string | null; locationId: string | null }) {
  if (v.categoryId && !(await db.productCategory.findFirst({ where: { id: v.categoryId, organizationId } }))) {
    throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { categoryId: ["Warengruppe nicht gefunden."] });
  }
  if (v.locationId && !(await db.warehouseLocation.findFirst({ where: { id: v.locationId, warehouse: { storeId } } }))) {
    throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { locationId: ["Lagerplatz gehört nicht zu diesem Markt."] });
  }
}

const duplicateCode = (code: string) => new ConflictError(`Die Regalnummer ${code} ist in diesem Markt schon vergeben.`, { reason: "DUPLICATE_CODE", fieldErrors: { code: ["Regalnummer schon vergeben."] } });

export async function createFixture(ctx: InventoryContext, input: unknown): Promise<FixtureView> {
  requirePermission(ctx, "space.manage");
  const v = parse(fixtureCreateSchema, input);
  const { store } = await resolveStore(ctx.organizationId, v.storeId);
  if (v.storeId && store.id !== v.storeId) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { storeId: ["Markt nicht gefunden."] });
  await checkRefs(ctx.organizationId, store.id, v);
  const { storeId: _s, ...data } = v;
  try {
    const id = await db.$transaction(async (tx) => {
      const f = await tx.spaceFixture.create({ data: { ...data, organizationId: ctx.organizationId, storeId: store.id } });
      await audit(tx, ctx.organizationId, actorOf(ctx), "SpaceFixture", f.id, "CREATE", { code: f.code, name: f.name, type: f.type, x: f.x, y: f.y, widthCm: f.widthCm, depthCm: f.depthCm, shelfCount: f.shelfCount });
      return f.id;
    });
    return getFixture(ctx, id);
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw duplicateCode(v.code);
    throw e;
  }
}

export async function updateFixture(ctx: InventoryContext, id: string, input: unknown): Promise<FixtureView> {
  requirePermission(ctx, "space.manage");
  const v = parse(fixtureUpdateSchema, input);
  const f = await loadFixture(ctx.organizationId, id);
  await checkRefs(ctx.organizationId, f.storeId, v);
  const highest = Math.max(0, ...f.placements.map((p) => p.shelfNo));
  if (v.shelfCount < highest) {
    const msg = `Auf Boden ${highest} stehen noch Artikel. Bitte zuerst umplatzieren.`;
    throw new ValidationError(msg, { shelfCount: [msg] });
  }
  const { version, ...data } = v;
  try {
    await db.$transaction(async (tx) => {
      const u = await tx.spaceFixture.updateMany({ where: { id, version }, data: { ...data, version: { increment: 1 } } });
      if (u.count === 0) throw new ConflictError("Das Regal wurde zwischenzeitlich geändert. Bitte neu laden.", { reason: "STALE_VERSION" });
      const changes = Object.fromEntries(Object.entries(data).filter(([k, val]) => (f as unknown as Record<string, unknown>)[k] !== val).map(([k, val]) => [k, { from: (f as unknown as Record<string, unknown>)[k] ?? null, to: val }]));
      await audit(tx, ctx.organizationId, actorOf(ctx), "SpaceFixture", id, "UPDATE", changes);
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw duplicateCode(v.code);
    throw e;
  }
  return getFixture(ctx, id);
}

export async function deleteFixture(ctx: InventoryContext, id: string): Promise<{ deleted: true }> {
  requirePermission(ctx, "space.manage");
  const f = await loadFixture(ctx.organizationId, id);
  if (f.placements.length) throw new ConflictError(`Auf Regal ${f.code} stehen noch ${f.placements.length} Artikel. Bitte zuerst entfernen oder das Regal deaktivieren.`, { reason: "HAS_PLACEMENTS" });
  await db.$transaction(async (tx) => {
    await tx.spaceFixture.delete({ where: { id } });
    await audit(tx, ctx.organizationId, actorOf(ctx), "SpaceFixture", id, "DELETE", { code: f.code, name: f.name });
  });
  return { deleted: true };
}

export async function updateFloor(ctx: InventoryContext, storeId: string, input: unknown) {
  requirePermission(ctx, "space.manage");
  const v = parse(floorSchema, input);
  if (!isUuid(storeId)) throw new NotFoundError("Markt nicht gefunden.");
  const s = await db.store.findFirst({ where: { id: storeId, organizationId: ctx.organizationId } });
  if (!s) throw new NotFoundError("Markt nicht gefunden.");
  await db.$transaction(async (tx) => {
    await tx.store.update({ where: { id: storeId }, data: v });
    await audit(tx, ctx.organizationId, actorOf(ctx), "Store", storeId, "FLOOR", { from: { widthCm: s.floorWidthCm, depthCm: s.floorDepthCm }, to: { widthCm: v.floorWidthCm, depthCm: v.floorDepthCm } });
  });
  return { storeId, floorWidthCm: v.floorWidthCm, floorDepthCm: v.floorDepthCm };
}

function assertShelf(f: { code: string; shelfCount: number }, shelfNo: number) {
  if (shelfNo > f.shelfCount) {
    const msg = `Regal ${f.code} hat nur ${f.shelfCount} Böden.`;
    throw new ValidationError(msg, { shelfNo: [msg] });
  }
}

export async function addPlacement(ctx: InventoryContext, fixtureId: string, input: unknown): Promise<FixtureView> {
  requirePermission(ctx, "space.manage");
  const v = parse(placementCreateSchema, input);
  const f = await loadFixture(ctx.organizationId, fixtureId);
  if (!f.isActive) throw new ConflictError(`Regal ${f.code} ist deaktiviert.`, { reason: "INACTIVE" });
  assertShelf(f, v.shelfNo);
  const p = await db.product.findFirst({ where: { id: v.productId, organizationId: ctx.organizationId } });
  if (!p) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { productId: ["Artikel nicht gefunden."] });
  if (NOT_PLACEABLE.includes(p.status)) throw new ValidationError(`Artikel ${p.articleNumber} ist ausgelistet und kann nicht platziert werden.`, { productId: ["Artikel ist ausgelistet."] });
  if (f.placements.some((x) => x.productId === p.id && x.shelfNo === v.shelfNo)) {
    throw new ValidationError(`Artikel ${p.articleNumber} steht schon auf Boden ${v.shelfNo}. Bitte dort die Facings ändern.`, { productId: ["Schon auf diesem Boden."] });
  }
  const position = v.position ?? Math.max(0, ...f.placements.filter((x) => x.shelfNo === v.shelfNo).map((x) => x.position)) + 1;
  await db.$transaction(async (tx) => {
    await tx.spacePlacement.create({ data: { fixtureId, productId: p.id, shelfNo: v.shelfNo, position, facings: v.facings, unitsPerFacing: v.unitsPerFacing, facingWidthCm: v.facingWidthCm, note: v.note } });
    await audit(tx, ctx.organizationId, actorOf(ctx), "SpaceFixture", fixtureId, "PLACE", { articleNumber: p.articleNumber, shelfNo: v.shelfNo, position, facings: v.facings, unitsPerFacing: v.unitsPerFacing });
  });
  return getFixture(ctx, fixtureId);
}

async function loadPlacement(ctx: InventoryContext, fixtureId: string, placementId: string) {
  const f = await loadFixture(ctx.organizationId, fixtureId);
  const p = f.placements.find((x) => x.id === placementId);
  if (!p) throw new NotFoundError("Platzierung nicht gefunden.");
  return { f, p };
}

export async function updatePlacement(ctx: InventoryContext, fixtureId: string, placementId: string, input: unknown): Promise<FixtureView> {
  requirePermission(ctx, "space.manage");
  const v = parse(placementUpdateSchema, input);
  const { f, p } = await loadPlacement(ctx, fixtureId, placementId);
  assertShelf(f, v.shelfNo);
  if (v.shelfNo !== p.shelfNo && f.placements.some((x) => x.productId === p.productId && x.shelfNo === v.shelfNo)) {
    throw new ValidationError(`Der Artikel steht schon auf Boden ${v.shelfNo}.`, { shelfNo: ["Schon auf diesem Boden."] });
  }
  await db.$transaction(async (tx) => {
    await tx.spacePlacement.update({ where: { id: placementId }, data: { shelfNo: v.shelfNo, position: v.position, facings: v.facings, unitsPerFacing: v.unitsPerFacing, facingWidthCm: v.facingWidthCm, note: v.note } });
    await audit(tx, ctx.organizationId, actorOf(ctx), "SpaceFixture", fixtureId, "PLACEMENT_UPDATE", {
      articleNumber: p.product.articleNumber,
      from: { shelfNo: p.shelfNo, position: p.position, facings: p.facings, unitsPerFacing: p.unitsPerFacing },
      to: { shelfNo: v.shelfNo, position: v.position, facings: v.facings, unitsPerFacing: v.unitsPerFacing },
    });
  });
  return getFixture(ctx, fixtureId);
}

export async function removePlacement(ctx: InventoryContext, fixtureId: string, placementId: string): Promise<FixtureView> {
  requirePermission(ctx, "space.manage");
  const { p } = await loadPlacement(ctx, fixtureId, placementId);
  await db.$transaction(async (tx) => {
    await tx.spacePlacement.delete({ where: { id: placementId } });
    await audit(tx, ctx.organizationId, actorOf(ctx), "SpaceFixture", fixtureId, "PLACEMENT_REMOVE", { articleNumber: p.product.articleNumber, shelfNo: p.shelfNo, facings: p.facings });
  });
  return getFixture(ctx, fixtureId);
}

/** Regalplätze eines Artikels (für die Artikelansicht) */
export async function placementsForProduct(ctx: InventoryContext, productId: string) {
  if (!ctx.permissions.has("space.read") || !isUuid(productId)) return [];
  const rows = await db.spacePlacement.findMany({ where: { productId, fixture: { organizationId: ctx.organizationId, isActive: true } }, include: { fixture: { include: { store: true } } }, orderBy: [{ fixture: { code: "asc" } }, { shelfNo: "desc" }] });
  return rows.map((r) => ({ fixtureId: r.fixtureId, fixtureCode: r.fixture.code, fixtureName: r.fixture.name, storeCode: r.fixture.store.code, shelfNo: r.shelfNo, facings: r.facings, capacity: capacity(r.facings, r.unitsPerFacing) }));
}
