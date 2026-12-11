import Decimal from "decimal.js";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { parse, type Clock, type InventoryContext } from "@/modules/inventory/context";
import { costBasis, loadPriceLists, pricingProductInclude, resolvePrices, supplierCosts } from "@/modules/pricing/data";
import {
  CELL_ADVICE,
  classifyAbc,
  classifyXyz,
  coverageDays,
  daysSince,
  isSlowMover,
  PERIOD_DAYS,
  periodStart,
  usablePeriods,
  type AbcClass,
  type XyzClass,
} from "./calc";
import { assortmentApplySchema, assortmentQuerySchema, assortmentSettingsSchema, CELLS } from "./schema";

/**
 * Sortimentsanalyse: ABC nach Umsatz, XYZ nach Gleichmäßigkeit des Absatzes, Langsamdreher nach letztem
 * Verkauf. Grundlage ist das Bestandsbuch (Verkäufe abzüglich Kundenretouren und Stornos). Bewertet wird der
 * Absatz mit dem heute gültigen Verkaufspreis brutto der zentralen Preisliste, ohne Preis mit dem Einstandspreis
 * (Annahme A31). Die Analyse rechnet bei jedem Aufruf neu; in den Artikelstamm übernommen wird sie nur auf
 * ausdrücklichen Wunsch (mit Protokoll).
 */

export type AssortmentSettingsValues = { periodCount: number; aSharePercent: string; bSharePercent: string; xMaxCv: string; yMaxCv: string; slowMoverDays: number };
export const DEFAULT_ASSORTMENT_SETTINGS: AssortmentSettingsValues = { periodCount: 12, aSharePercent: "80.00", bSharePercent: "95.00", xMaxCv: "0.500", yMaxCv: "1.000", slowMoverDays: 90 };

/** Artikelstatus, die in die Analyse eingehen (gelistete und auslaufende Artikel) */
const ANALYZED_STATUSES = ["ACTIVE", "PHASE_OUT", "BLOCKED"] as const;

export type AssortmentItem = {
  productId: string;
  articleNumber: string;
  name: string;
  status: string;
  categoryId: string | null;
  category: string | null;
  unit: string;
  sold: string;
  revenue: string;
  valueBasis: "PRICE" | "COST" | "NONE";
  abc: AbcClass;
  xyz: XyzClass | null;
  xyzReason: "OK" | "NO_DEMAND" | "SHORT_HISTORY";
  cv: string | null;
  rank: number;
  sharePercent: string;
  cumulativePercent: string;
  /** Absatz je Periode, älteste zuerst (nur die nutzbaren Perioden) */
  series: string[];
  currentAbc: AbcClass | null;
  currentXyz: XyzClass | null;
  changed: boolean;
  stock: string;
  stockValue: string | null;
  lastSaleAt: string | null;
  daysSinceSale: number | null;
  coverageDays: number | null;
  slowMover: boolean;
};

export type MatrixCell = { cell: (typeof CELLS)[number]; count: number; revenue: string; sharePercent: string; advice: string };

export type AssortmentAnalysis = {
  settings: AssortmentSettingsValues;
  periodFrom: string;
  periodTo: string;
  periodDays: number;
  totals: { products: number; revenue: string; withoutValue: number; changed: number; slowMovers: number; slowMoverValue: string; noSales: number; shortHistory: number };
  matrix: MatrixCell[];
  /** Artikel mit ABC-Klasse, aber ohne XYZ (zu kurze Historie) je ABC-Klasse */
  unclassified: Record<AbcClass, number>;
  items: AssortmentItem[];
  lastRun: { id: string; createdAt: string; createdByName: string; changedCount: number; analyzedCount: number } | null;
};

type Client = Prisma.TransactionClient | typeof db;

export async function loadAssortmentSettings(organizationId: string, client: Client = db): Promise<AssortmentSettingsValues> {
  const s = await client.assortmentSettings.findUnique({ where: { organizationId } });
  if (!s) return DEFAULT_ASSORTMENT_SETTINGS;
  return { periodCount: s.periodCount, aSharePercent: s.aSharePercent.toFixed(2), bSharePercent: s.bSharePercent.toFixed(2), xMaxCv: s.xMaxCv.toFixed(3), yMaxCv: s.yMaxCv.toFixed(3), slowMoverDays: s.slowMoverDays };
}

export async function getAssortmentSettings(ctx: InventoryContext): Promise<AssortmentSettingsValues> {
  requirePermission(ctx, "assortment.read");
  return loadAssortmentSettings(ctx.organizationId);
}

export async function updateAssortmentSettings(ctx: InventoryContext, input: unknown): Promise<AssortmentSettingsValues> {
  requirePermission(ctx, "assortment.manage");
  const v = parse(assortmentSettingsSchema, input);
  const before = await loadAssortmentSettings(ctx.organizationId);
  await db.$transaction(async (tx) => {
    const data = { ...v, updatedById: ctx.userId };
    await tx.assortmentSettings.upsert({ where: { organizationId: ctx.organizationId }, create: { organizationId: ctx.organizationId, ...data }, update: data });
    const after = await loadAssortmentSettings(ctx.organizationId, tx);
    const changes: Record<string, { old: unknown; new: unknown }> = {};
    for (const k of Object.keys(after) as (keyof AssortmentSettingsValues)[]) if (String(before[k]) !== String(after[k])) changes[k] = { old: before[k], new: after[k] };
    if (Object.keys(changes).length) {
      await tx.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "AssortmentSettings", entityId: ctx.organizationId, action: "UPDATE", changes: changes as Prisma.InputJsonValue, userId: ctx.userId, userName: ctx.userName } });
    }
  });
  return loadAssortmentSettings(ctx.organizationId);
}

/** Bewegungsart „Absatz“: Verkäufe, Kundenretouren und deren Stornos (Vorzeichen: Abgang positiv) */
const SALES_FILTER = Prisma.sql`(p.type IN ('SALE', 'CUSTOMER_RETURN') OR (p.type = 'REVERSAL' AND o.type IN ('SALE', 'CUSTOMER_RETURN')))`;

async function compute(organizationId: string, now: Date): Promise<AssortmentAnalysis> {
  const settings = await loadAssortmentSettings(organizationId);
  const count = settings.periodCount;
  const from = periodStart(now, count);
  const periodSeconds = PERIOD_DAYS * 86_400;

  const [products, periodRows, lastSales, firstMoves, stockRows, lastRun] = await Promise.all([
    db.product.findMany({ where: { organizationId, status: { in: [...ANALYZED_STATUSES] } }, include: { ...pricingProductInclude, category: true }, orderBy: { articleNumber: "asc" } }),
    db.$queryRaw<{ product_id: string; idx: number; sold: Prisma.Decimal }[]>`
      SELECT m.product_id::text AS product_id,
             floor(extract(epoch FROM (${now}::timestamptz - m.posted_at)) / ${periodSeconds})::int AS idx,
             -sum(m.quantity) AS sold
      FROM stock_movements m
      JOIN stock_postings p ON p.id = m.posting_id
      LEFT JOIN stock_postings o ON o.id = p.reversal_of_id
      WHERE m.organization_id = ${organizationId}::uuid AND m.posted_at > ${from} AND m.posted_at <= ${now} AND ${SALES_FILTER}
      GROUP BY 1, 2`,
    // letzter nicht stornierter Verkauf (gesamte Historie)
    db.$queryRaw<{ product_id: string; at: Date }[]>`
      SELECT m.product_id::text AS product_id, max(m.posted_at) AS at
      FROM stock_movements m JOIN stock_postings p ON p.id = m.posting_id
      WHERE m.organization_id = ${organizationId}::uuid AND p.type = 'SALE' AND m.posted_at <= ${now}
        AND NOT EXISTS (SELECT 1 FROM stock_postings r WHERE r.reversal_of_id = p.id)
      GROUP BY 1`,
    db.$queryRaw<{ product_id: string; at: Date }[]>`
      SELECT product_id::text AS product_id, min(posted_at) AS at FROM stock_movements
      WHERE organization_id = ${organizationId}::uuid AND posted_at <= ${now} GROUP BY 1`,
    db.$queryRaw<{ product_id: string; qty: Prisma.Decimal }[]>`
      SELECT product_id::text AS product_id, sum(quantity) AS qty FROM stock_balances
      WHERE organization_id = ${organizationId}::uuid GROUP BY 1`,
    db.assortmentRun.findFirst({ where: { organizationId }, orderBy: { createdAt: "desc" } }),
  ]);

  const { central } = await loadPriceLists(organizationId);
  const prices = await resolvePrices(organizationId, products.map((p) => p.id), now, { centralId: central.id });
  const lastSale = new Map(lastSales.map((r) => [r.product_id, r.at]));
  const firstMove = new Map(firstMoves.map((r) => [r.product_id, r.at]));
  const stock = new Map(stockRows.map((r) => [r.product_id, new Decimal(r.qty.toString())]));
  const series = new Map<string, Decimal[]>();
  for (const r of periodRows) {
    if (r.idx < 0 || r.idx >= count) continue;
    const s = series.get(r.product_id) ?? Array.from({ length: count }, () => new Decimal(0));
    s[r.idx] = s[r.idx].plus(r.sold.toString());
    series.set(r.product_id, s);
  }

  const base = products.map((p) => {
    const s = series.get(p.id) ?? Array.from({ length: count }, () => new Decimal(0));
    const usable = usablePeriods(firstMove.get(p.id) ?? null, now, count);
    const used = s.slice(0, usable).reverse();
    const sold = Decimal.max(s.reduce((a, b) => a.plus(b), new Decimal(0)), 0);
    const gross = prices.get(p.id)?.effective?.grossPrice ?? null;
    const cost = costBasis(supplierCosts(p))?.cost?.netNetCost ?? null;
    const valueBasis: AssortmentItem["valueBasis"] = gross ? "PRICE" : cost ? "COST" : "NONE";
    const unitValue = gross ?? cost ?? "0";
    const onHand = stock.get(p.id) ?? new Decimal(0);
    return { p, used, sold, valueBasis, revenue: sold.times(unitValue).toDecimalPlaces(2, Decimal.ROUND_HALF_UP), onHand, cost };
  });

  const abc = classifyAbc(base.map((b) => ({ id: b.p.id, value: b.revenue })), settings.aSharePercent, settings.bSharePercent);
  const totalRevenue = base.reduce((s, b) => s.plus(b.revenue), new Decimal(0));

  const items: AssortmentItem[] = base.map(({ p, used, sold, valueBasis, revenue, onHand, cost }) => {
    const a = abc.get(p.id)!;
    const x = classifyXyz(used, settings.xMaxCv, settings.yMaxCv);
    const last = lastSale.get(p.id) ?? null;
    const currentAbc = (p.abcClass as AbcClass | null) ?? null;
    const currentXyz = (p.xyzClass as XyzClass | null) ?? null;
    const changed = currentAbc !== a.cls || (x.cls !== null && currentXyz !== x.cls);
    const windowDays = used.length * PERIOD_DAYS;
    return {
      productId: p.id,
      articleNumber: p.articleNumber,
      name: p.name,
      status: p.status,
      categoryId: p.categoryId,
      category: p.category?.name ?? null,
      unit: p.baseUnit.code,
      sold: sold.toFixed(3),
      revenue: revenue.toFixed(2),
      valueBasis,
      abc: a.cls,
      xyz: x.cls,
      xyzReason: x.reason,
      cv: x.cv,
      rank: a.rank,
      sharePercent: a.sharePercent,
      cumulativePercent: a.cumulativePercent,
      series: used.map((v) => v.toFixed(3)),
      currentAbc,
      currentXyz,
      changed,
      stock: onHand.toFixed(3),
      stockValue: cost ? onHand.times(cost).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2) : null,
      lastSaleAt: last?.toISOString() ?? null,
      daysSinceSale: daysSince(last, now),
      coverageDays: coverageDays(onHand, used.reduce((s, v) => s.plus(v), new Decimal(0)), windowDays),
      slowMover: isSlowMover(onHand, last, now, settings.slowMoverDays),
    };
  });
  items.sort((x, y) => x.rank - y.rank);

  const matrix: MatrixCell[] = CELLS.map((cell) => {
    const inCell = items.filter((i) => `${i.abc}${i.xyz}` === cell);
    const rev = inCell.reduce((s, i) => s.plus(i.revenue), new Decimal(0));
    return { cell, count: inCell.length, revenue: rev.toFixed(2), sharePercent: totalRevenue.isZero() ? "0.00" : rev.div(totalRevenue).times(100).toFixed(2), advice: CELL_ADVICE[cell] };
  });
  const slow = items.filter((i) => i.slowMover);
  return {
    settings,
    periodFrom: from.toISOString(),
    periodTo: now.toISOString(),
    periodDays: count * PERIOD_DAYS,
    totals: {
      products: items.length,
      revenue: totalRevenue.toFixed(2),
      withoutValue: items.filter((i) => i.valueBasis === "NONE" && Number(i.sold) > 0).length,
      changed: items.filter((i) => i.changed).length,
      slowMovers: slow.length,
      slowMoverValue: slow.reduce((s, i) => s.plus(i.stockValue ?? "0"), new Decimal(0)).toFixed(2),
      noSales: items.filter((i) => Number(i.sold) === 0).length,
      shortHistory: items.filter((i) => i.xyzReason === "SHORT_HISTORY").length,
    },
    matrix,
    unclassified: { A: 0, B: 0, C: 0, ...Object.fromEntries((["A", "B", "C"] as const).map((c) => [c, items.filter((i) => i.abc === c && i.xyz === null).length])) },
    items,
    lastRun: lastRun ? { id: lastRun.id, createdAt: lastRun.createdAt.toISOString(), createdByName: lastRun.createdByName, changedCount: lastRun.changedCount, analyzedCount: lastRun.analyzedCount } : null,
  };
}

export async function buildAssortmentAnalysis(ctx: InventoryContext, rawQuery: unknown = {}, clock: Clock = {}): Promise<AssortmentAnalysis & { filtered: AssortmentItem[] }> {
  requirePermission(ctx, "assortment.read");
  const q = parse(assortmentQuerySchema, rawQuery);
  const analysis = await compute(ctx.organizationId, clock.now ?? new Date());
  const term = q.q?.toLowerCase();
  const filtered = analysis.items.filter(
    (i) =>
      (q.view !== "CHANGES" || i.changed) &&
      (q.view !== "SLOW" || i.slowMover) &&
      (q.view !== "NO_SALES" || Number(i.sold) === 0) &&
      (!q.cell || `${i.abc}${i.xyz}` === q.cell) &&
      (!q.abc || i.abc === q.abc) &&
      (!q.categoryId || i.categoryId === q.categoryId) &&
      (!term || i.articleNumber.toLowerCase().includes(term) || i.name.toLowerCase().includes(term)),
  );
  // Langsamdreher nach gebundenem Kapital, sonst nach Umsatzrang
  if (q.view === "SLOW") filtered.sort((x, y) => Number(y.stockValue ?? 0) - Number(x.stockValue ?? 0));
  return { ...analysis, filtered };
}

/**
 * Übernimmt die berechneten Klassen in den Artikelstamm (Felder ABC-/XYZ-Klasse) und protokolliert die
 * Übernahme. Eine offene XYZ-Klasse (zu kurze Historie) lässt den vorhandenen Wert unverändert.
 */
export async function applyAssortmentClasses(ctx: InventoryContext, input: unknown = {}, clock: Clock = {}): Promise<{ runId: string; changed: number; analyzed: number }> {
  requirePermission(ctx, "assortment.manage");
  const v = parse(assortmentApplySchema, input);
  const now = clock.now ?? new Date();
  const analysis = await compute(ctx.organizationId, now);
  const only = v.productIds.length ? new Set(v.productIds) : null;
  const changes = analysis.items.filter((i) => i.changed && (!only || only.has(i.productId)));
  return db.$transaction(
    async (tx) => {
      for (const i of changes) {
        const nextXyz = i.xyz ?? i.currentXyz;
        const diff: Record<string, { old: unknown; new: unknown }> = {};
        if (i.currentAbc !== i.abc) diff.abcClass = { old: i.currentAbc, new: i.abc };
        if (i.currentXyz !== nextXyz) diff.xyzClass = { old: i.currentXyz, new: nextXyz };
        // Nur übernehmen, wenn der Stamm seit der Berechnung nicht anders geändert wurde
        const r = await tx.product.updateMany({
          where: { id: i.productId, organizationId: ctx.organizationId, abcClass: i.currentAbc, xyzClass: i.currentXyz },
          data: { abcClass: i.abc, xyzClass: nextXyz, version: { increment: 1 }, updatedById: ctx.userId },
        });
        if (r.count === 0) continue;
        await tx.auditLog.create({
          data: { organizationId: ctx.organizationId, entityType: "Product", entityId: i.productId, action: "ASSORTMENT_CLASS", changes: { ...diff, revenue: { old: null, new: i.revenue }, cv: { old: null, new: i.cv } } as Prisma.InputJsonValue, userId: ctx.userId, userName: ctx.userName },
        });
      }
      const run = await tx.assortmentRun.create({
        data: {
          organizationId: ctx.organizationId,
          periodFrom: new Date(analysis.periodFrom),
          periodTo: new Date(analysis.periodTo),
          params: analysis.settings as unknown as Prisma.InputJsonValue,
          summary: { totals: analysis.totals, matrix: analysis.matrix.map((m) => ({ cell: m.cell, count: m.count, revenue: m.revenue })), productIds: changes.map((c) => c.productId) } as unknown as Prisma.InputJsonValue,
          analyzedCount: analysis.items.length,
          changedCount: changes.length,
          createdById: ctx.userId,
          createdByName: ctx.userName,
        },
      });
      return { runId: run.id, changed: changes.length, analyzed: analysis.items.length };
    },
    { timeout: 60_000 },
  );
}

/** CSV-Export der Analyse (Semikolon, deutsches Zahlenformat, für Excel) */
export function analysisCsv(items: AssortmentItem[]): string {
  const n = (v: string | number | null) => (v === null ? "" : String(v).replace(".", ","));
  const header = ["Rang", "Artikelnummer", "Bezeichnung", "Warengruppe", "Absatz", "Einheit", "Umsatz", "Anteil %", "kumuliert %", "ABC", "XYZ", "Variationskoeffizient", "ABC bisher", "XYZ bisher", "Bestand", "Lagerwert EK", "letzter Verkauf", "Reichweite Tage", "Langsamdreher"];
  const esc = (s: string) => (/[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const rows = items.map((i) =>
    [i.rank, i.articleNumber, i.name, i.category ?? "", n(i.sold), i.unit, n(i.revenue), n(i.sharePercent), n(i.cumulativePercent), i.abc, i.xyz ?? "", n(i.cv), i.currentAbc ?? "", i.currentXyz ?? "", n(i.stock), n(i.stockValue), i.lastSaleAt?.slice(0, 10) ?? "", n(i.coverageDays), i.slowMover ? "ja" : "nein"]
      .map((c) => esc(String(c)))
      .join(";"),
  );
  return "﻿" + [header.join(";"), ...rows].join("\r\n") + "\r\n";
}
