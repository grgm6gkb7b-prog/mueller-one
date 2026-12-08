import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { ValidationError } from "@/server/errors";
import { normalizeBarcode } from "@/modules/products/gtin";
import { zodToFieldErrors } from "@/modules/products/schema";
import { dec, loadPriceLists, loadSettings } from "./data";
import { pricingListQuerySchema, type PricingListQuery } from "./schema";
import type { PricingContext } from "./service";

/**
 * Preisübersicht mit Prüfliste. Gültiger Zentralpreis und Einstandspreis werden in SQL
 * ermittelt, damit Filter (negative Marge, fehlender EK …) über alle Artikel serverseitig
 * und paginiert funktionieren. Die Formeln entsprechen calc.ts/resolve.ts; ein
 * Integrationstest prüft die Übereinstimmung mit der TypeScript-Kalkulation.
 */
export type PricingListItem = {
  id: string;
  articleNumber: string;
  name: string;
  status: string;
  category: string | null;
  taxRatePercent: string | null;
  grossPrice: string | null;
  regularGrossPrice: string | null;
  isPromotion: boolean;
  netPrice: string | null;
  landedCost: string | null;
  marginPercent: string | null;
  targetMarginPercent: string;
  pendingCount: number;
  scheduledCount: number;
  flags: ("NO_PRICE" | "NO_COST" | "NEGATIVE_MARGIN" | "BELOW_TARGET" | "NO_TAX")[];
};

export type PricingListResult = { items: PricingListItem[]; total: number; page: number; pageSize: number; counts: Record<string, number> };

type Row = {
  id: string;
  article_number: string;
  name: string;
  status: string;
  category: string | null;
  tax_rate: Prisma.Decimal | null;
  promo_gross: Prisma.Decimal | null;
  regular_gross: Prisma.Decimal | null;
  eff_gross: Prisma.Decimal | null;
  eff_net: Prisma.Decimal | null;
  landed: Prisma.Decimal | null;
  margin: Prisma.Decimal | null;
  target: Prisma.Decimal;
  pending: bigint;
  scheduled: bigint;
  total: bigint;
};

export function parsePricingQuery(raw: unknown): PricingListQuery {
  const r = pricingListQuerySchema.safeParse(raw);
  if (!r.success) throw new ValidationError("Ungültige Suchparameter.", zodToFieldErrors(r.error));
  return r.data;
}

function baseSql(orgId: string, centralId: string, now: Date, defaultTarget: string) {
  return Prisma.sql`
    WITH cur AS (
      SELECT DISTINCT ON (ph.product_id, ph.type) ph.product_id, ph.type, ph.gross_price, ph.net_price
      FROM price_history ph
      WHERE ph.organization_id = ${orgId}::uuid AND ph.price_list_id = ${centralId}::uuid AND ph.status = 'APPROVED'
        AND ph.effective_from <= ${now} AND (ph.valid_to IS NULL OR ph.valid_to > ${now})
      ORDER BY ph.product_id, ph.type, ph.effective_from DESC, ph.created_at DESC
    ),
    cost AS (
      -- Einkaufspreise je Basiseinheit (Annahme A11); Reihenfolge wie costBasis(): Hauptlieferant zuerst
      SELECT DISTINCT ON (sp.product_id) sp.product_id,
        round(
          sp.list_purchase_price * (1 - coalesce(sp.discount_percent, 0) / 100)
          + coalesce(sp.freight_cost_amount, 0)
          + sp.list_purchase_price * (1 - coalesce(sp.discount_percent, 0) / 100) * coalesce(sp.freight_cost_percent, 0) / 100
        , 4) AS landed
      FROM supplier_products sp
      JOIN products pr ON pr.id = sp.product_id
      WHERE pr.organization_id = ${orgId}::uuid AND sp.is_active AND sp.list_purchase_price IS NOT NULL
      ORDER BY sp.product_id, sp.is_preferred DESC, sp.created_at ASC
    ),
    base AS (
      SELECT p.id, p.article_number, p.name, p.status::text AS status, p.category_id,
        CASE WHEN c.id IS NULL THEN NULL ELSE c.code || ' ' || c.name END AS category,
        tc.rate_percent AS tax_rate,
        promo.gross_price AS promo_gross,
        reg.gross_price AS regular_gross,
        coalesce(promo.gross_price, reg.gross_price) AS eff_gross,
        coalesce(promo.net_price, reg.net_price) AS eff_net,
        cost.landed,
        CASE WHEN coalesce(promo.net_price, reg.net_price) > 0 AND cost.landed IS NOT NULL
          THEN round((coalesce(promo.net_price, reg.net_price) - cost.landed) / coalesce(promo.net_price, reg.net_price) * 100, 4) END AS margin,
        coalesce(pp.target_margin_percent, ${defaultTarget}::numeric) AS target,
        (SELECT count(*) FROM price_history x WHERE x.product_id = p.id AND x.status = 'PENDING_APPROVAL') AS pending,
        (SELECT count(*) FROM price_history x WHERE x.product_id = p.id AND x.status = 'APPROVED' AND x.effective_from > ${now}) AS scheduled,
        p.category_id AS cat_id
      FROM products p
      LEFT JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN tax_codes tc ON tc.id = p.tax_code_id
      LEFT JOIN product_pricing pp ON pp.product_id = p.id
      LEFT JOIN cur promo ON promo.product_id = p.id AND promo.type = 'PROMOTION'
      LEFT JOIN cur reg ON reg.product_id = p.id AND reg.type = 'REGULAR'
      LEFT JOIN cost ON cost.product_id = p.id
      WHERE p.organization_id = ${orgId}::uuid AND p.status <> 'DELISTED'
    )`;
}

const FILTER_SQL: Record<string, Prisma.Sql> = {
  ALL: Prisma.sql`TRUE`,
  NO_PRICE: Prisma.sql`eff_gross IS NULL`,
  NO_COST: Prisma.sql`landed IS NULL`,
  NEGATIVE_MARGIN: Prisma.sql`eff_net IS NOT NULL AND landed IS NOT NULL AND eff_net < landed`,
  BELOW_TARGET: Prisma.sql`margin IS NOT NULL AND margin >= 0 AND margin < target`,
  PENDING: Prisma.sql`pending > 0`,
  PROMOTION: Prisma.sql`promo_gross IS NOT NULL`,
};

export async function listPricing(ctx: PricingContext, raw: unknown, clock: { now?: Date } = {}): Promise<PricingListResult> {
  requirePermission(ctx, "price.read");
  const query = parsePricingQuery(raw);
  const now = clock.now ?? new Date();
  const { central } = await loadPriceLists(ctx.organizationId);
  const settings = await loadSettings(ctx.organizationId);
  const base = baseSql(ctx.organizationId, central.id, now, settings.defaultTargetMarginPercent);

  const conditions: Prisma.Sql[] = [FILTER_SQL[query.filter]];
  if (query.q) {
    const like = `%${query.q.replace(/[\\%_]/g, (m) => "\\" + m)}%`;
    const code = normalizeBarcode(query.q);
    conditions.push(Prisma.sql`(article_number ILIKE ${like} OR name ILIKE ${like} OR EXISTS (SELECT 1 FROM product_barcodes b WHERE b.product_id = base.id AND b.organization_id = ${ctx.organizationId}::uuid AND b.code = ${code}))`);
  }
  if (query.categoryId) {
    conditions.push(Prisma.sql`cat_id IN (SELECT c2.id FROM product_categories c2 JOIN product_categories root ON root.id = ${query.categoryId}::uuid WHERE c2.organization_id = ${ctx.organizationId}::uuid AND (c2.path = root.path OR c2.path LIKE root.path || '/%'))`);
  }
  const where = Prisma.join(conditions, " AND ");

  const rows = await db.$queryRaw<Row[]>`
    ${base}
    SELECT base.*, count(*) OVER () AS total FROM base
    WHERE ${where}
    ORDER BY article_number
    LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`;

  const countRows = await db.$queryRaw<{ no_price: bigint; no_cost: bigint; negative: bigint; below: bigint; pending: bigint; promo: bigint; total: bigint }[]>`
    ${base}
    SELECT count(*) FILTER (WHERE ${FILTER_SQL.NO_PRICE}) AS no_price,
           count(*) FILTER (WHERE ${FILTER_SQL.NO_COST}) AS no_cost,
           count(*) FILTER (WHERE ${FILTER_SQL.NEGATIVE_MARGIN}) AS negative,
           count(*) FILTER (WHERE ${FILTER_SQL.BELOW_TARGET}) AS below,
           count(*) FILTER (WHERE ${FILTER_SQL.PENDING}) AS pending,
           count(*) FILTER (WHERE ${FILTER_SQL.PROMOTION}) AS promo,
           count(*) AS total
    FROM base`;
  const c = countRows[0];

  return {
    page: query.page,
    pageSize: query.pageSize,
    total: rows.length ? Number(rows[0].total) : 0,
    counts: {
      ALL: Number(c.total),
      NO_PRICE: Number(c.no_price),
      NO_COST: Number(c.no_cost),
      NEGATIVE_MARGIN: Number(c.negative),
      BELOW_TARGET: Number(c.below),
      PENDING: Number(c.pending),
      PROMOTION: Number(c.promo),
    },
    items: rows.map((r) => {
      const flags: PricingListItem["flags"] = [];
      if (r.eff_gross === null) flags.push("NO_PRICE");
      if (r.landed === null) flags.push("NO_COST");
      if (r.tax_rate === null) flags.push("NO_TAX");
      if (r.eff_net !== null && r.landed !== null && r.eff_net.lt(r.landed)) flags.push("NEGATIVE_MARGIN");
      else if (r.margin !== null && r.margin.lt(r.target)) flags.push("BELOW_TARGET");
      return {
        id: r.id,
        articleNumber: r.article_number,
        name: r.name,
        status: r.status,
        category: r.category,
        taxRatePercent: dec(r.tax_rate),
        grossPrice: dec(r.eff_gross),
        regularGrossPrice: dec(r.regular_gross),
        isPromotion: r.promo_gross !== null,
        netPrice: dec(r.eff_net),
        landedCost: dec(r.landed),
        marginPercent: dec(r.margin),
        targetMarginPercent: dec(r.target)!,
        pendingCount: Number(r.pending),
        scheduledCount: Number(r.scheduled),
        flags,
      };
    }),
  };
}
