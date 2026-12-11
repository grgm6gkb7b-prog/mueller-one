import Decimal from "decimal.js";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { ConflictError, NotFoundError, ValidationError } from "@/server/errors";
import { normalizeBarcode } from "@/modules/products/gtin";
import { actorOf, isUuid, parse, type Clock, type InventoryContext } from "./context";
import { POSTING_TYPES, type Bucket, type PostingType } from "./labels";
import { postStock, type LedgerLine, type PostingResult, type StockIssue } from "./ledger";
import { manualPostingSchema, movementQuerySchema, reversalSchema, stockListQuerySchema, type ManualPostingInput, type StockListQuery } from "./schema";
import { incomingByProduct, type IncomingInfo } from "@/modules/purchasing/orders";

// ─────────────────────────────────────────────────────────────
// Manuelle Buchungen und Storno
// ─────────────────────────────────────────────────────────────

/** Übersetzt eine manuelle Buchung in Ledger-Zeilen (vorzeichenbehaftet, Basiseinheit). */
export function manualLines(v: ManualPostingInput): LedgerLine[] {
  const q = new Decimal(v.quantity);
  switch (v.type) {
    case "OPENING_BALANCE":
    case "CUSTOMER_RETURN":
      return [{ productId: v.productId, locationId: v.locationId, bucket: v.toBucket, quantity: q }];
    case "SALE":
    case "SUPPLIER_RETURN":
    case "WRITE_OFF":
    case "BREAKAGE":
    case "THEFT":
      return [{ productId: v.productId, locationId: v.locationId, bucket: v.fromBucket, quantity: q.neg() }];
    case "TRANSFER":
      return [
        { productId: v.productId, locationId: v.locationId, bucket: v.bucket, quantity: q.neg() },
        { productId: v.productId, locationId: v.toLocationId, bucket: v.bucket, quantity: q },
      ];
    case "STATUS_CHANGE":
      return [
        { productId: v.productId, locationId: v.locationId, bucket: v.fromBucket, quantity: q.neg() },
        { productId: v.productId, locationId: v.locationId, bucket: v.toBucket, quantity: q },
      ];
    case "PACK_CONVERSION":
    case "DISPLAY_BREAKDOWN":
      return [
        { productId: v.productId, locationId: v.locationId, bucket: "UNRESTRICTED", quantity: q.neg() },
        ...v.targets.map((t) => ({ productId: t.productId, locationId: v.locationId, bucket: "UNRESTRICTED" as const, quantity: new Decimal(t.quantity) })),
      ];
  }
}

export type PostingSummary = PostingResult & { posting: PostingDetail };

export async function createManualPosting(ctx: InventoryContext, input: unknown, clock: Clock = {}): Promise<PostingSummary> {
  requirePermission(ctx, "inventory.post");
  const v = parse(manualPostingSchema, input);
  const result = await postStock({
    organizationId: ctx.organizationId,
    type: v.type,
    idempotencyKey: `M:${v.idempotencyKey}`,
    sourceType: "MANUAL",
    reason: v.reason,
    note: v.note,
    lines: manualLines(v),
    actor: actorOf(ctx),
    now: clock.now ?? new Date(),
  });
  return { ...result, posting: await loadPosting(ctx.organizationId, result.postingId) };
}

/** Storniert eine manuelle Buchung durch eine Gegenbuchung. Belege (Wareneingang, Inventur, Reservierung) werden über ihren Beleg korrigiert. */
export async function reversePosting(ctx: InventoryContext, postingId: string, input: unknown, clock: Clock = {}): Promise<PostingSummary> {
  requirePermission(ctx, "inventory.reverse");
  const v = parse(reversalSchema, input);
  if (!isUuid(postingId)) throw new NotFoundError("Buchung nicht gefunden.");
  const posting = await db.stockPosting.findFirst({ where: { id: postingId, organizationId: ctx.organizationId }, include: { movements: true, reversedBy: true } });
  if (!posting) throw new NotFoundError("Buchung nicht gefunden.");
  if (posting.type === "REVERSAL") throw new ConflictError("Eine Stornobuchung kann nicht storniert werden. Bitte stattdessen neu buchen.");
  if (posting.sourceType !== "MANUAL") {
    const where: Record<string, string> = {
      GoodsReceipt: "wird im Wareneingang korrigiert",
      InventorySession: "wird über eine neue Inventur korrigiert",
      CustomerOrder: "wird im Kundenauftrag korrigiert",
      CustomerReturn: "aus einer Kundenretoure. Ware, die nicht wieder verkauft wird, über eine Lieferantenretoure oder Abschrift ausbuchen",
      SupplierReturn: "aus einer versendeten Lieferantenretoure. Zurückkommende Ware bitte als Wareneingang erfassen",
      PosReceipt: "aus einem Kassenbon. Zurückgebrachte Ware bitte als Kundenretoure erfassen",
    };
    const text = where[posting.sourceType] ?? "wird über die Reservierung korrigiert";
    throw new ConflictError(text.startsWith("aus ") ? `Diese Buchung stammt ${text}.` : `Diese Buchung stammt aus einem Beleg und ${text}.`, { reason: "DOCUMENT_POSTING" });
  }
  if (posting.reversedBy) {
    // Wiederholung desselben Stornos: vorhandenen Beleg liefern
    if (posting.reversedBy.idempotencyKey === `REV:${posting.id}`) return { postingId: posting.reversedBy.id, replayed: true, warnings: posting.reversedBy.warnings as unknown as StockIssue[], posting: await loadPosting(ctx.organizationId, posting.reversedBy.id) };
    throw new ConflictError("Diese Buchung wurde bereits storniert.");
  }
  const result = await postStock({
    organizationId: ctx.organizationId,
    type: "REVERSAL",
    idempotencyKey: `REV:${posting.id}`,
    sourceType: "MANUAL",
    sourceId: null,
    reversalOfId: posting.id,
    reason: v.reason,
    lines: posting.movements.map((m) => ({ productId: m.productId, locationId: m.locationId, bucket: m.bucket, quantity: new Decimal(m.quantity.toString()).neg() })),
    actor: actorOf(ctx),
    now: clock.now ?? new Date(),
  });
  return { ...result, posting: await loadPosting(ctx.organizationId, result.postingId) };
}

// ─────────────────────────────────────────────────────────────
// Lesen: Beleg, Bestandsübersicht, Artikelbestand, Journal
// ─────────────────────────────────────────────────────────────

export type PostingDetail = {
  id: string;
  type: PostingType;
  sourceType: string;
  sourceId: string | null;
  reason: string | null;
  note: string | null;
  postedAt: string;
  createdByName: string;
  warnings: StockIssue[];
  reversalOfId: string | null;
  reversedById: string | null;
  reversible: boolean;
  lines: { lineNo: number; productId: string; articleNumber: string; productName: string; unit: string; locationId: string; locationCode: string; bucket: Bucket; quantity: string }[];
};

const postingInclude = {
  movements: { orderBy: { lineNo: "asc" }, include: { product: { include: { baseUnit: true } }, location: true } },
  reversedBy: { select: { id: true } },
} satisfies Prisma.StockPostingInclude;

function toPostingDetail(p: Prisma.StockPostingGetPayload<{ include: typeof postingInclude }>): PostingDetail {
  return {
    id: p.id,
    type: p.type,
    sourceType: p.sourceType,
    sourceId: p.sourceId,
    reason: p.reason,
    note: p.note,
    postedAt: p.postedAt.toISOString(),
    createdByName: p.createdByName,
    warnings: p.warnings as unknown as StockIssue[],
    reversalOfId: p.reversalOfId,
    reversedById: p.reversedBy?.id ?? null,
    reversible: p.sourceType === "MANUAL" && p.type !== "REVERSAL" && !p.reversedBy,
    lines: p.movements.map((m) => ({
      lineNo: m.lineNo,
      productId: m.productId,
      articleNumber: m.product.articleNumber,
      productName: m.product.name,
      unit: m.product.baseUnit.code,
      locationId: m.locationId,
      locationCode: m.location.code,
      bucket: m.bucket,
      quantity: m.quantity.toFixed(3),
    })),
  };
}

async function loadPosting(organizationId: string, id: string): Promise<PostingDetail> {
  const p = await db.stockPosting.findFirst({ where: { id, organizationId }, include: postingInclude });
  if (!p) throw new NotFoundError("Buchung nicht gefunden.");
  return toPostingDetail(p);
}

export async function getPosting(ctx: InventoryContext, id: string): Promise<PostingDetail> {
  requirePermission(ctx, "inventory.read");
  if (!isUuid(id)) throw new NotFoundError("Buchung nicht gefunden.");
  return loadPosting(ctx.organizationId, id);
}

export type StockListItem = {
  id: string;
  articleNumber: string;
  name: string;
  status: string;
  unit: string;
  book: string;
  free: string;
  reserved: string;
  blocked: string;
  damaged: string;
  minStock: string | null;
  belowMin: boolean;
  locations: number;
};
export type StockListResult = { items: StockListItem[]; total: number; page: number; pageSize: number; counts: Record<StockListQuery["filter"], number> };

export function parseStockQuery(raw: unknown): StockListQuery {
  return parse(stockListQuerySchema, raw);
}

type StockRow = {
  id: string;
  article_number: string;
  name: string;
  status: string;
  unit: string;
  min_stock: Prisma.Decimal | null;
  book: Prisma.Decimal;
  free: Prisma.Decimal;
  reserved: Prisma.Decimal;
  blocked: Prisma.Decimal;
  damaged: Prisma.Decimal;
  locations: bigint;
  has_stock: boolean;
};

const FILTER_SQL: Record<StockListQuery["filter"], Prisma.Sql> = {
  ALL: Prisma.sql`has_stock`,
  NEGATIVE: Prisma.sql`(free < 0 OR book < 0)`,
  BELOW_MIN: Prisma.sql`(status IN ('ACTIVE', 'PHASE_OUT') AND min_stock IS NOT NULL AND free < min_stock)`,
  RESERVED: Prisma.sql`reserved > 0`,
  BLOCKED: Prisma.sql`blocked > 0`,
  DAMAGED: Prisma.sql`damaged > 0`,
  NO_STOCK: Prisma.sql`(status IN ('ACTIVE', 'PHASE_OUT') AND NOT has_stock)`,
};

/**
 * Bestandsübersicht je Artikel (Summe über Lagerplätze, optional je Lager). Buchbestand = Summe aller
 * Bestandsarten; frei verfügbar = Bestandsart UNRESTRICTED.
 */
export async function listStock(ctx: InventoryContext, rawQuery: unknown): Promise<StockListResult> {
  requirePermission(ctx, "inventory.read");
  const q = parseStockQuery(rawQuery);
  const org = ctx.organizationId;
  const whFilter = q.warehouseId ? Prisma.sql`AND l.warehouse_id = ${q.warehouseId}::uuid` : Prisma.empty;
  const term = q.q ? `%${q.q.replace(/[\\%_]/g, (m) => "\\" + m)}%` : null;
  const search = q.q
    ? Prisma.sql`AND (p.article_number ILIKE ${term} OR p.name ILIKE ${term} OR p.brand ILIKE ${term}
        OR EXISTS (SELECT 1 FROM product_barcodes pb WHERE pb.product_id = p.id AND pb.code = ${normalizeBarcode(q.q)}))`
    : Prisma.empty;
  const base = Prisma.sql`
    WITH bal AS (
      SELECT b.product_id,
        sum(b.quantity) AS book,
        coalesce(sum(b.quantity) FILTER (WHERE b.bucket = 'UNRESTRICTED'), 0) AS free,
        coalesce(sum(b.quantity) FILTER (WHERE b.bucket = 'RESERVED'), 0) AS reserved,
        coalesce(sum(b.quantity) FILTER (WHERE b.bucket = 'BLOCKED'), 0) AS blocked,
        coalesce(sum(b.quantity) FILTER (WHERE b.bucket = 'DAMAGED'), 0) AS damaged,
        count(DISTINCT b.location_id) FILTER (WHERE b.quantity <> 0) AS locations,
        bool_or(b.quantity <> 0) AS has_stock
      FROM stock_balances b
      JOIN warehouse_locations l ON l.id = b.location_id
      WHERE b.organization_id = ${org}::uuid ${whFilter}
      GROUP BY b.product_id
    ),
    rows AS (
      SELECT p.id, p.article_number, p.name, p.status::text AS status, u.code AS unit, p.min_stock,
        coalesce(bal.book, 0) AS book, coalesce(bal.free, 0) AS free, coalesce(bal.reserved, 0) AS reserved,
        coalesce(bal.blocked, 0) AS blocked, coalesce(bal.damaged, 0) AS damaged,
        coalesce(bal.locations, 0) AS locations, coalesce(bal.has_stock, false) AS has_stock
      FROM products p
      JOIN product_units u ON u.id = p.base_unit_id
      LEFT JOIN bal ON bal.product_id = p.id
      WHERE p.organization_id = ${org}::uuid AND (p.status <> 'DELISTED' OR bal.has_stock) ${search}
    )`;
  const offset = (q.page - 1) * q.pageSize;
  const [rows, countRows] = await Promise.all([
    db.$queryRaw<(StockRow & { total: bigint })[]>`${base}
      SELECT *, count(*) OVER () AS total FROM rows WHERE ${FILTER_SQL[q.filter]}
      ORDER BY article_number LIMIT ${q.pageSize} OFFSET ${offset}`,
    db.$queryRaw<Record<string, bigint>[]>`${base}
      SELECT
        count(*) FILTER (WHERE ${FILTER_SQL.ALL}) AS "ALL",
        count(*) FILTER (WHERE ${FILTER_SQL.NEGATIVE}) AS "NEGATIVE",
        count(*) FILTER (WHERE ${FILTER_SQL.BELOW_MIN}) AS "BELOW_MIN",
        count(*) FILTER (WHERE ${FILTER_SQL.RESERVED}) AS "RESERVED",
        count(*) FILTER (WHERE ${FILTER_SQL.BLOCKED}) AS "BLOCKED",
        count(*) FILTER (WHERE ${FILTER_SQL.DAMAGED}) AS "DAMAGED",
        count(*) FILTER (WHERE ${FILTER_SQL.NO_STOCK}) AS "NO_STOCK"
      FROM rows`,
  ]);
  const counts = Object.fromEntries(Object.entries(countRows[0] ?? {}).map(([k, v]) => [k, Number(v)])) as StockListResult["counts"];
  return {
    items: rows.map((r) => ({
      id: r.id,
      articleNumber: r.article_number,
      name: r.name,
      status: r.status,
      unit: r.unit,
      book: r.book.toFixed(3),
      free: r.free.toFixed(3),
      reserved: r.reserved.toFixed(3),
      blocked: r.blocked.toFixed(3),
      damaged: r.damaged.toFixed(3),
      minStock: r.min_stock?.toFixed(3) ?? null,
      belowMin: r.min_stock !== null && new Decimal(r.free.toString()).lt(r.min_stock.toString()),
      locations: Number(r.locations),
    })),
    total: Number(rows[0]?.total ?? 0),
    page: q.page,
    pageSize: q.pageSize,
    counts,
  };
}

export type ProductStock = {
  product: { id: string; articleNumber: string; name: string; status: string; unit: string; unitName: string; decimals: number; minStock: string | null; safetyStock: string | null; targetStock: string | null; defaultLocation: string | null };
  totals: Record<Bucket | "book", string>;
  locations: { locationId: string; label: string; isActive: boolean; book: string; buckets: Record<Bucket, string> }[];
  reservations: { id: string; locationLabel: string; quantity: string; reference: string; expiresAt: string | null; createdAt: string; createdByName: string }[];
  lastCount: { sessionId: string; number: string; countedQuantity: string; bookQuantity: string; locationCode: string; postedAt: string } | null;
  movements: (PostingDetail["lines"][number] & { postingId: string; type: PostingType; reason: string | null; postedAt: string; createdByName: string; sourceType: string; sourceId: string | null; reversible: boolean; reversed: boolean })[];
  /** Offene Bestellmenge (Zulauf) aus freigegebenen und übermittelten Bestellungen */
  incoming: IncomingInfo | null;
};

const ZERO = "0.000";

export async function getProductStock(ctx: InventoryContext, productId: string): Promise<ProductStock> {
  requirePermission(ctx, "inventory.read");
  if (!isUuid(productId)) throw new NotFoundError("Artikel nicht gefunden.");
  const product = await db.product.findFirst({ where: { id: productId, organizationId: ctx.organizationId }, include: { baseUnit: true } });
  if (!product) throw new NotFoundError("Artikel nicht gefunden.");
  const [balances, reservations, lastItem, movements] = await Promise.all([
    db.stockBalance.findMany({ where: { productId, organizationId: ctx.organizationId }, include: { location: { include: { warehouse: { include: { store: true } } } } } }),
    db.stockReservation.findMany({ where: { productId, organizationId: ctx.organizationId, status: "ACTIVE" }, include: { location: true }, orderBy: { createdAt: "asc" } }),
    db.inventoryItem.findFirst({
      where: { productId, session: { organizationId: ctx.organizationId, status: "POSTED" }, countedQuantity: { not: null } },
      include: { session: true, location: true },
      orderBy: { session: { postedAt: "desc" } },
    }),
    db.stockMovement.findMany({
      where: { productId, organizationId: ctx.organizationId },
      include: { posting: { include: { reversedBy: { select: { id: true } } } }, location: true },
      orderBy: [{ postedAt: "desc" }, { lineNo: "asc" }],
      take: 200,
    }),
  ]);
  const totals: Record<Bucket | "book", Decimal> = { book: new Decimal(0), UNRESTRICTED: new Decimal(0), RESERVED: new Decimal(0), BLOCKED: new Decimal(0), DAMAGED: new Decimal(0) };
  const byLoc = new Map<string, ProductStock["locations"][number] & { _b: Record<Bucket, Decimal> }>();
  for (const b of balances) {
    const q = new Decimal(b.quantity.toString());
    totals[b.bucket] = totals[b.bucket].plus(q);
    totals.book = totals.book.plus(q);
    let e = byLoc.get(b.locationId);
    if (!e) {
      const l = b.location;
      e = { locationId: l.id, label: `${l.warehouse.store.code} · ${l.warehouse.code} · ${l.code}`, isActive: l.isActive, book: ZERO, buckets: { UNRESTRICTED: ZERO, RESERVED: ZERO, BLOCKED: ZERO, DAMAGED: ZERO }, _b: { UNRESTRICTED: new Decimal(0), RESERVED: new Decimal(0), BLOCKED: new Decimal(0), DAMAGED: new Decimal(0) } };
      byLoc.set(b.locationId, e);
    }
    e._b[b.bucket] = e._b[b.bucket].plus(q);
  }
  const locations = [...byLoc.values()]
    .map(({ _b, ...e }) => ({ ...e, book: Object.values(_b).reduce((a, x) => a.plus(x), new Decimal(0)).toFixed(3), buckets: Object.fromEntries(Object.entries(_b).map(([k, v]) => [k, v.toFixed(3)])) as Record<Bucket, string> }))
    .filter((e) => Object.values(e.buckets).some((v) => v !== ZERO))
    .sort((a, b) => a.label.localeCompare(b.label));
  return {
    product: {
      id: product.id,
      articleNumber: product.articleNumber,
      name: product.name,
      status: product.status,
      unit: product.baseUnit.code,
      unitName: product.baseUnit.name,
      decimals: product.baseUnit.decimals,
      minStock: product.minStock?.toFixed(3) ?? null,
      safetyStock: product.safetyStock?.toFixed(3) ?? null,
      targetStock: product.targetStock?.toFixed(3) ?? null,
      defaultLocation: product.defaultLocation,
    },
    totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, v.toFixed(3)])) as ProductStock["totals"],
    locations,
    reservations: reservations.map((r) => ({ id: r.id, locationLabel: r.location.code, quantity: r.quantity.toFixed(3), reference: r.reference, expiresAt: r.expiresAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString(), createdByName: r.createdByName })),
    lastCount: lastItem
      ? { sessionId: lastItem.sessionId, number: lastItem.session.number, countedQuantity: lastItem.countedQuantity!.toFixed(3), bookQuantity: lastItem.bookQuantity.toFixed(3), locationCode: lastItem.location.code, postedAt: lastItem.session.postedAt!.toISOString() }
      : null,
    movements: movements.map((m) => ({
      postingId: m.postingId,
      type: m.posting.type,
      reason: m.posting.reason,
      postedAt: m.postedAt.toISOString(),
      createdByName: m.posting.createdByName,
      sourceType: m.posting.sourceType,
      sourceId: m.posting.sourceId,
      reversible: m.posting.sourceType === "MANUAL" && m.posting.type !== "REVERSAL" && !m.posting.reversedBy,
      reversed: !!m.posting.reversedBy,
      lineNo: m.lineNo,
      productId: m.productId,
      articleNumber: product.articleNumber,
      productName: product.name,
      unit: product.baseUnit.code,
      locationId: m.locationId,
      locationCode: m.location.code,
      bucket: m.bucket,
      quantity: m.quantity.toFixed(3),
    })),
    incoming: (await incomingByProduct(ctx.organizationId, [product.id])).get(product.id) ?? null,
  };
}

export type JournalResult = { items: PostingDetail[]; total: number; page: number; pageSize: number };

/** Buchungsjournal (Belege mit Zeilen), neueste zuerst */
export async function listPostings(ctx: InventoryContext, rawQuery: unknown): Promise<JournalResult> {
  requirePermission(ctx, "inventory.read");
  const q = parse(movementQuerySchema, rawQuery);
  if (q.type && !(POSTING_TYPES as readonly string[]).includes(q.type)) {
    throw new ValidationError("Ungültige Suchparameter.", { type: ["Unbekannte Buchungsart."] });
  }
  const where: Prisma.StockPostingWhereInput = {
    organizationId: ctx.organizationId,
    ...(q.type ? { type: q.type as PostingType } : {}),
    ...(q.productId || q.locationId ? { movements: { some: { ...(q.productId ? { productId: q.productId } : {}), ...(q.locationId ? { locationId: q.locationId } : {}) } } } : {}),
  };
  const [rows, total] = await Promise.all([
    db.stockPosting.findMany({ where, include: postingInclude, orderBy: [{ postedAt: "desc" }, { id: "desc" }], skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    db.stockPosting.count({ where }),
  ]);
  return { items: rows.map(toPostingDetail), total, page: q.page, pageSize: q.pageSize };
}

// ─────────────────────────────────────────────────────────────
// Artikelsuche per Scan (Wareneingang, Inventur)
// ─────────────────────────────────────────────────────────────

export type ScannedProduct = { id: string; articleNumber: string; name: string; unit: string; decimals: number; defaultLocation: string | null; status: string };

/**
 * Sucht einen Artikel exakt über Barcode (GTIN/EAN, auch weitere Barcodes), interne Artikelnummer
 * oder – wenn ein Lieferant angegeben ist – dessen Lieferantenartikelnummer.
 */
export async function findProductByCode(organizationId: string, code: string, supplierId?: string | null): Promise<ScannedProduct | null> {
  const select = { id: true, articleNumber: true, name: true, status: true, defaultLocation: true, baseUnit: { select: { code: true, decimals: true } } } as const;
  const normalized = normalizeBarcode(code);
  const byBarcode = normalized ? await db.productBarcode.findFirst({ where: { organizationId, code: normalized }, select: { product: { select } } }) : null;
  const p =
    byBarcode?.product ??
    (await db.product.findFirst({ where: { organizationId, articleNumber: code.trim() }, select })) ??
    (supplierId ? (await db.supplierProduct.findFirst({ where: { supplierId, supplierArticleNumber: code.trim(), product: { organizationId } }, select: { product: { select } } }))?.product : null);
  if (!p) return null;
  return { id: p.id, articleNumber: p.articleNumber, name: p.name, unit: p.baseUnit.code, decimals: p.baseUnit.decimals, defaultLocation: p.defaultLocation, status: p.status };
}
