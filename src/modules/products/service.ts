import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission, type AuthContext } from "@/server/authz/guard";
import { ConflictError, NotFoundError, ValidationError, type FieldErrors } from "@/server/errors";
import { classifyBarcode, normalizeBarcode } from "./gtin";
import { computeQuality, type QualityIssue } from "./quality";
import { nextArticleNumber } from "./article-number";
import { loadPriceLists, resolvePrices } from "@/modules/pricing/data";
import {
  crossFieldErrors,
  productCreateSchema,
  productListQuerySchema,
  productUpdateSchema,
  zodToFieldErrors,
  type ProductFields,
  type ProductListQuery,
} from "./schema";

type Tx = Prisma.TransactionClient;
export type ServiceContext = Pick<AuthContext, "userId" | "userName" | "organizationId" | "permissions">;

// ─────────────────────────────────────────────────────────────
// Referenzen (Warengruppe, Steuer, Einheiten, Lieferanten)
// ─────────────────────────────────────────────────────────────

type RefRow = { id: string; label: string };
export type ResolvedRefs = {
  category: RefRow | null;
  taxCode: RefRow | null;
  baseUnit: RefRow;
  salesUnit: RefRow | null;
  purchaseUnit: RefRow | null;
  suppliers: Map<string, RefRow>;
};

export type Lookups = {
  categories: { id: string; code: string; name: string; path: string; level: number; label: string }[];
  taxCodes: { id: string; key: string; description: string; ratePercent: string; label: string }[];
  units: { id: string; code: string; name: string; label: string }[];
  suppliers: { id: string; supplierNumber: string; name: string; label: string }[];
};

/** Alle Auswahllisten einer Organisation (für Formulare, Import-Zuordnung und Validierung). */
export async function loadLookups(organizationId: string, client: Tx | typeof db = db): Promise<Lookups> {
  const [categories, taxCodes, units, suppliers] = await Promise.all([
    client.productCategory.findMany({ where: { organizationId, isActive: true }, orderBy: { path: "asc" } }),
    client.taxCode.findMany({ where: { organizationId, isActive: true }, orderBy: { key: "asc" } }),
    client.productUnit.findMany({ where: { organizationId }, orderBy: { code: "asc" } }),
    client.supplier.findMany({ where: { organizationId, isActive: true }, orderBy: { name: "asc" } }),
  ]);
  return {
    categories: categories.map((c) => ({ id: c.id, code: c.code, name: c.name, path: c.path, level: c.level, label: `${c.code} ${c.name}` })),
    taxCodes: taxCodes.map((t) => ({
      id: t.id,
      key: t.key,
      description: t.description,
      ratePercent: t.ratePercent.toString(),
      label: `${t.key} – ${t.description} (${t.ratePercent.toString().replace(".", ",")} %)`,
    })),
    units: units.map((u) => ({ id: u.id, code: u.code, name: u.name, label: `${u.code} (${u.name})` })),
    suppliers: suppliers.map((s) => ({ id: s.id, supplierNumber: s.supplierNumber, name: s.name, label: `${s.supplierNumber} ${s.name}` })),
  };
}

export function resolveRefsFromLookups(lookups: Lookups, fields: ProductFields): { refs: ResolvedRefs | null; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const find = <T extends { id: string; label: string }>(list: T[], id: string | null, field: string, msg: string) => {
    if (!id) return null;
    const hit = list.find((x) => x.id === id);
    if (!hit) (errors[field] ??= []).push(msg);
    return hit ? { id: hit.id, label: hit.label } : null;
  };
  const category = find(lookups.categories, fields.categoryId, "categoryId", "Warengruppe existiert nicht oder ist inaktiv.");
  const taxCode = find(lookups.taxCodes, fields.taxCodeId, "taxCodeId", "Steuerschlüssel existiert nicht.");
  const baseUnit = find(lookups.units, fields.baseUnitId, "baseUnitId", "Basiseinheit existiert nicht.");
  const salesUnit = find(lookups.units, fields.salesUnitId, "salesUnitId", "Verkaufseinheit existiert nicht.");
  const purchaseUnit = find(lookups.units, fields.purchaseUnitId, "purchaseUnitId", "Einkaufseinheit existiert nicht.");
  const suppliers = new Map<string, RefRow>();
  fields.suppliers.forEach((s, i) => {
    const hit = find(lookups.suppliers, s.supplierId, `suppliers.${i}.supplierId`, "Lieferant existiert nicht oder ist inaktiv.");
    if (hit) suppliers.set(hit.id, hit);
  });
  if (Object.keys(errors).length || !baseUnit) return { refs: null, errors };
  return { refs: { category, taxCode, baseUnit, salesUnit, purchaseUnit, suppliers }, errors };
}

// ─────────────────────────────────────────────────────────────
// Eindeutigkeit (Artikelnummer, Barcodes)
// ─────────────────────────────────────────────────────────────

export async function uniquenessErrors(
  client: Tx | typeof db,
  organizationId: string,
  fields: Pick<ProductFields, "articleNumber" | "gtin" | "additionalBarcodes">,
  excludeProductId: string | null,
): Promise<FieldErrors> {
  const errors: FieldErrors = {};
  const sameNumber = await client.product.findFirst({
    where: { organizationId, articleNumber: fields.articleNumber, ...(excludeProductId ? { NOT: { id: excludeProductId } } : {}) },
    select: { id: true, name: true },
  });
  if (sameNumber) {
    errors.articleNumber = [`Artikelnummer ist bereits vergeben (${sameNumber.name}).`];
  }
  const codes = [fields.gtin, ...fields.additionalBarcodes].filter((c): c is string => !!c);
  if (codes.length) {
    const taken = await client.productBarcode.findMany({
      where: { organizationId, code: { in: codes }, ...(excludeProductId ? { NOT: { productId: excludeProductId } } : {}) },
      include: { product: { select: { articleNumber: true } } },
    });
    for (const t of taken) {
      const field = t.code === fields.gtin ? "gtin" : "additionalBarcodes";
      (errors[field] ??= []).push(`Barcode ${t.code} ist bereits Artikel ${t.product.articleNumber} zugeordnet.`);
    }
  }
  return errors;
}

// ─────────────────────────────────────────────────────────────
// Snapshot und Änderungsvergleich (für die Änderungshistorie)
// ─────────────────────────────────────────────────────────────

export type ProductSnapshot = Record<string, string | number | boolean | null | Record<string, unknown>[]>;

export function buildSnapshot(fields: ProductFields, refs: ResolvedRefs): ProductSnapshot {
  return {
    articleNumber: fields.articleNumber,
    name: fields.name,
    shortDescription: fields.shortDescription,
    longDescription: fields.longDescription,
    brand: fields.brand,
    manufacturer: fields.manufacturer,
    manufacturerArticleNumber: fields.manufacturerArticleNumber,
    gtin: fields.gtin,
    additionalBarcodes: [...fields.additionalBarcodes].sort().join(", ") || null,
    category: refs.category?.label ?? null,
    taxCode: refs.taxCode?.label ?? null,
    baseUnit: refs.baseUnit.label,
    salesUnit: refs.salesUnit?.label ?? null,
    purchaseUnit: refs.purchaseUnit?.label ?? null,
    purchaseUnitFactor: normDec(fields.purchaseUnitFactor),
    packagingQuantity: normDec(fields.packagingQuantity),
    status: fields.status,
    assortmentType: fields.assortmentType,
    season: fields.season,
    serialNumberRequired: fields.serialNumberRequired,
    depositRequired: fields.depositRequired,
    depositAmount: normDec(fields.depositAmount),
    minStock: normDec(fields.minStock),
    safetyStock: normDec(fields.safetyStock),
    targetStock: normDec(fields.targetStock),
    replenishmentDays: fields.replenishmentDays,
    defaultLocation: fields.defaultLocation,
    abcClass: fields.abcClass,
    xyzClass: fields.xyzClass,
    suppliers: fields.suppliers
      .map((s) => ({
        supplier: refs.suppliers.get(s.supplierId)?.label ?? s.supplierId,
        supplierArticleNumber: s.supplierArticleNumber,
        isPreferred: s.isPreferred,
        listPurchasePrice: normDec(s.listPurchasePrice),
        minOrderQuantity: normDec(s.minOrderQuantity),
        leadTimeDays: s.leadTimeDays,
      }))
      .sort((a, b) => String(a.supplier).localeCompare(String(b.supplier))),
  };
}

/** Normalisiert Dezimalwerte ("12.500" → "12.5"), damit Vergleiche nicht an Formatierung scheitern. */
export function normDec(v: string | null | undefined): string | null {
  if (v === null || v === undefined || v === "") return null;
  const [i, f = ""] = String(v).split(".");
  const frac = f.replace(/0+$/, "");
  const int = i.replace(/^(-?)0+(?=\d)/, "$1");
  return frac ? `${int}.${frac}` : int;
}

export function diffSnapshots(before: ProductSnapshot, after: ProductSnapshot): Record<string, { old: unknown; new: unknown }> {
  const changes: Record<string, { old: unknown; new: unknown }> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = before[key] ?? null;
    const b = after[key] ?? null;
    if (JSON.stringify(a) !== JSON.stringify(b)) changes[key] = { old: a, new: b };
  }
  return changes;
}

// ─────────────────────────────────────────────────────────────
// Lesen
// ─────────────────────────────────────────────────────────────

const detailInclude = {
  category: true,
  taxCode: true,
  baseUnit: true,
  salesUnit: true,
  purchaseUnit: true,
  barcodes: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] },
  unitConversions: true,
  supplierProducts: { where: { isActive: true }, include: { supplier: true }, orderBy: [{ isPreferred: "desc" }, { createdAt: "asc" }] },
} satisfies Prisma.ProductInclude;

type ProductWithDetails = Prisma.ProductGetPayload<{ include: typeof detailInclude }>;

const dec = (v: Prisma.Decimal | null) => (v === null ? null : normDec(v.toString()));

export function toProductFields(p: ProductWithDetails): ProductFields {
  const conversion = p.purchaseUnitId ? p.unitConversions.find((c) => c.fromUnitId === p.purchaseUnitId && c.toUnitId === p.baseUnitId) : null;
  return {
    articleNumber: p.articleNumber,
    name: p.name,
    shortDescription: p.shortDescription,
    longDescription: p.longDescription,
    brand: p.brand,
    manufacturer: p.manufacturer,
    manufacturerArticleNumber: p.manufacturerArticleNumber,
    gtin: p.barcodes.find((b) => b.isPrimary)?.code ?? null,
    additionalBarcodes: p.barcodes.filter((b) => !b.isPrimary).map((b) => b.code),
    categoryId: p.categoryId,
    taxCodeId: p.taxCodeId,
    baseUnitId: p.baseUnitId,
    salesUnitId: p.salesUnitId,
    purchaseUnitId: p.purchaseUnitId,
    purchaseUnitFactor: conversion ? dec(conversion.factor) : p.purchaseUnitId === p.baseUnitId && p.purchaseUnitId ? "1" : null,
    packagingQuantity: dec(p.packagingQuantity),
    status: p.status,
    assortmentType: p.assortmentType,
    season: p.season,
    serialNumberRequired: p.serialNumberRequired,
    depositRequired: p.depositRequired,
    depositAmount: dec(p.depositAmount),
    minStock: dec(p.minStock),
    safetyStock: dec(p.safetyStock),
    targetStock: dec(p.targetStock),
    replenishmentDays: p.replenishmentDays,
    defaultLocation: p.defaultLocation,
    abcClass: p.abcClass,
    xyzClass: p.xyzClass,
    suppliers: p.supplierProducts.map((sp) => ({
      supplierId: sp.supplierId,
      supplierArticleNumber: sp.supplierArticleNumber,
      isPreferred: sp.isPreferred,
      listPurchasePrice: dec(sp.listPurchasePrice),
      minOrderQuantity: dec(sp.minOrderQuantity),
      leadTimeDays: sp.leadTimeDays,
    })),
  };
}

function refsFromProduct(p: ProductWithDetails): ResolvedRefs {
  const label = (u: { code: string; name: string }) => `${u.code} (${u.name})`;
  return {
    category: p.category ? { id: p.category.id, label: `${p.category.code} ${p.category.name}` } : null,
    taxCode: p.taxCode
      ? { id: p.taxCode.id, label: `${p.taxCode.key} – ${p.taxCode.description} (${p.taxCode.ratePercent.toString().replace(".", ",")} %)` }
      : null,
    baseUnit: { id: p.baseUnit.id, label: label(p.baseUnit) },
    salesUnit: p.salesUnit ? { id: p.salesUnit.id, label: label(p.salesUnit) } : null,
    purchaseUnit: p.purchaseUnit ? { id: p.purchaseUnit.id, label: label(p.purchaseUnit) } : null,
    suppliers: new Map(p.supplierProducts.map((sp) => [sp.supplierId, { id: sp.supplierId, label: `${sp.supplier.supplierNumber} ${sp.supplier.name}` }])),
  };
}

export type ProductDetail = {
  id: string;
  version: number;
  qualityScore: number;
  qualityIssues: QualityIssue[];
  createdAt: string;
  updatedAt: string;
  fields: ProductFields;
  display: ProductSnapshot;
};

function toDetail(p: ProductWithDetails): ProductDetail {
  const fields = toProductFields(p);
  return {
    id: p.id,
    version: p.version,
    qualityScore: p.qualityScore,
    qualityIssues: p.qualityIssues as unknown as QualityIssue[],
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    fields,
    display: buildSnapshot(fields, refsFromProduct(p)),
  };
}

export async function getProduct(ctx: ServiceContext, id: string): Promise<ProductDetail> {
  requirePermission(ctx, "product.read");
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundError("Artikel nicht gefunden.");
  const p = await db.product.findFirst({ where: { id, organizationId: ctx.organizationId }, include: detailInclude });
  if (!p) throw new NotFoundError("Artikel nicht gefunden.");
  return toDetail(p);
}

export type ProductListItem = {
  id: string;
  articleNumber: string;
  name: string;
  brand: string | null;
  gtin: string | null;
  category: string | null;
  status: string;
  assortmentType: string;
  baseUnit: string;
  qualityScore: number;
  updatedAt: string;
  /** Aktuell gültiger Verkaufspreis brutto (zentrale Preisliste), null = noch kein Preis */
  salesPrice: string | null;
  /** true, wenn der gültige Preis ein Aktionspreis ist */
  isPromotion: boolean;
};

export type ProductListResult = {
  items: ProductListItem[];
  total: number;
  page: number;
  pageSize: number;
  /** Gesetzt, wenn die Suche exakt einen Barcode/eine Artikelnummer getroffen hat (Scanner). */
  exactMatchId: string | null;
};

export async function buildProductWhere(
  ctx: ServiceContext,
  query: ProductListQuery,
): Promise<{ where: Prisma.ProductWhereInput; exactMatchId: string | null }> {
  const where: Prisma.ProductWhereInput = { organizationId: ctx.organizationId };
  if (query.status) where.status = query.status;
  if (query.assortmentType) where.assortmentType = query.assortmentType;
  if (query.maxQuality !== undefined) where.qualityScore = { lte: query.maxQuality };
  if (query.categoryId) {
    const cat = await db.productCategory.findFirst({ where: { id: query.categoryId, organizationId: ctx.organizationId } });
    // Warengruppe inkl. aller Unterwarengruppen
    where.category = cat ? { path: { startsWith: cat.path } } : { id: query.categoryId };
  }

  let exactMatchId: string | null = null;
  if (query.q) {
    const q = query.q;
    const compact = normalizeBarcode(q);
    // Exakter Treffer per Barcode oder Artikelnummer hat Vorrang (Barcode-Scanner-Eingabe)
    const exact = await db.product.findFirst({
      where: {
        organizationId: ctx.organizationId,
        OR: [{ articleNumber: q }, { barcodes: { some: { organizationId: ctx.organizationId, code: compact } } }],
      },
      select: { id: true },
    });
    exactMatchId = exact?.id ?? null;
    where.OR = [
      { articleNumber: { contains: q, mode: "insensitive" } },
      { name: { contains: q, mode: "insensitive" } },
      { brand: { contains: q, mode: "insensitive" } },
      { manufacturerArticleNumber: { contains: q, mode: "insensitive" } },
      { barcodes: { some: { organizationId: ctx.organizationId, code: compact } } },
      { supplierProducts: { some: { supplierArticleNumber: q, isActive: true } } },
    ];
  }
  return { where, exactMatchId };
}

export function parseListQuery(rawQuery: unknown): ProductListQuery {
  const parsed = productListQuerySchema.safeParse(rawQuery);
  if (!parsed.success) throw new ValidationError("Ungültige Suchparameter.", zodToFieldErrors(parsed.error));
  return parsed.data;
}

export async function listProducts(ctx: ServiceContext, rawQuery: unknown): Promise<ProductListResult> {
  requirePermission(ctx, "product.read");
  const query = parseListQuery(rawQuery);
  const { where, exactMatchId } = await buildProductWhere(ctx, query);

  const [total, rows] = await Promise.all([
    db.product.count({ where }),
    db.product.findMany({
      where,
      orderBy: [{ [query.sort]: query.dir }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: { category: true, baseUnit: true, barcodes: { where: { isPrimary: true } } },
    }),
  ]);
  const { central } = await loadPriceLists(ctx.organizationId);
  const prices = await resolvePrices(ctx.organizationId, rows.map((r) => r.id), new Date(), { centralId: central.id });

  return {
    total,
    page: query.page,
    pageSize: query.pageSize,
    exactMatchId,
    items: rows.map((p) => ({
      id: p.id,
      articleNumber: p.articleNumber,
      name: p.name,
      brand: p.brand,
      gtin: p.barcodes[0]?.code ?? null,
      category: p.category ? `${p.category.code} ${p.category.name}` : null,
      status: p.status,
      assortmentType: p.assortmentType,
      baseUnit: p.baseUnit.code,
      qualityScore: p.qualityScore,
      updatedAt: p.updatedAt.toISOString(),
      salesPrice: prices.get(p.id)?.effective?.grossPrice ?? null,
      isPromotion: prices.get(p.id)?.effective?.type === "PROMOTION",
    })),
  };
}

export type HistoryEntry = {
  id: string;
  action: string;
  userName: string | null;
  createdAt: string;
  importBatchId: string | null;
  changes: Record<string, unknown>;
};

export async function getProductHistory(ctx: ServiceContext, id: string): Promise<HistoryEntry[]> {
  requirePermission(ctx, "product.history");
  const exists = await db.product.findFirst({ where: { id, organizationId: ctx.organizationId }, select: { id: true } });
  if (!exists) throw new NotFoundError("Artikel nicht gefunden.");
  const logs = await db.auditLog.findMany({
    where: { organizationId: ctx.organizationId, entityType: "Product", entityId: id },
    orderBy: { createdAt: "desc" },
    take: 500,
  });
  return logs.map((l) => ({
    id: l.id,
    action: l.action,
    userName: l.userName,
    createdAt: l.createdAt.toISOString(),
    importBatchId: l.importBatchId,
    changes: l.changes as Record<string, unknown>,
  }));
}

// ─────────────────────────────────────────────────────────────
// Schreiben
// ─────────────────────────────────────────────────────────────

function qualityFor(fields: ProductFields) {
  return computeQuality({ ...fields, suppliers: fields.suppliers });
}

function productData(fields: ProductFields, quality: { score: number; issues: QualityIssue[] }) {
  return {
    articleNumber: fields.articleNumber,
    name: fields.name,
    shortDescription: fields.shortDescription,
    longDescription: fields.longDescription,
    brand: fields.brand,
    manufacturer: fields.manufacturer,
    manufacturerArticleNumber: fields.manufacturerArticleNumber,
    categoryId: fields.categoryId,
    taxCodeId: fields.taxCodeId,
    baseUnitId: fields.baseUnitId,
    salesUnitId: fields.salesUnitId,
    purchaseUnitId: fields.purchaseUnitId,
    packagingQuantity: fields.packagingQuantity,
    status: fields.status,
    assortmentType: fields.assortmentType,
    season: fields.season,
    serialNumberRequired: fields.serialNumberRequired,
    depositRequired: fields.depositRequired,
    depositAmount: fields.depositAmount,
    minStock: fields.minStock,
    safetyStock: fields.safetyStock,
    targetStock: fields.targetStock,
    replenishmentDays: fields.replenishmentDays,
    defaultLocation: fields.defaultLocation,
    abcClass: fields.abcClass,
    xyzClass: fields.xyzClass,
    qualityScore: quality.score,
    qualityIssues: quality.issues as unknown as Prisma.InputJsonValue,
  };
}

async function writeDependents(tx: Tx, organizationId: string, productId: string, fields: ProductFields) {
  // Barcodes: vollständig ersetzen (keine buchungsrelevanten Daten)
  await tx.productBarcode.deleteMany({ where: { productId } });
  const barcodes = [
    ...(fields.gtin ? [{ code: fields.gtin, isPrimary: true }] : []),
    ...fields.additionalBarcodes.map((code) => ({ code, isPrimary: false })),
  ];
  if (barcodes.length) {
    await tx.productBarcode.createMany({
      data: barcodes.map((b) => ({ organizationId, productId, code: b.code, isPrimary: b.isPrimary, type: classifyBarcode(b.code) })),
    });
  }

  // Umrechnung Einkaufseinheit → Basiseinheit
  await tx.unitConversion.deleteMany({ where: { productId } });
  if (fields.purchaseUnitId && fields.purchaseUnitId !== fields.baseUnitId && fields.purchaseUnitFactor) {
    await tx.unitConversion.create({
      data: { productId, fromUnitId: fields.purchaseUnitId, toUnitId: fields.baseUnitId, factor: fields.purchaseUnitFactor },
    });
  }

  // Lieferanten: entfernte Zuordnungen werden deaktiviert, nicht gelöscht (Nachvollziehbarkeit)
  const keep = fields.suppliers.map((s) => s.supplierId);
  await tx.supplierProduct.updateMany({ where: { productId, supplierId: { notIn: keep } }, data: { isActive: false, isPreferred: false } });
  for (const s of fields.suppliers) {
    const data = {
      supplierArticleNumber: s.supplierArticleNumber,
      isPreferred: s.isPreferred,
      listPurchasePrice: s.listPurchasePrice,
      minOrderQuantity: s.minOrderQuantity,
      leadTimeDays: s.leadTimeDays,
      isActive: true,
    };
    await tx.supplierProduct.upsert({
      where: { supplierId_productId: { supplierId: s.supplierId, productId } },
      create: { supplierId: s.supplierId, productId, ...data },
      update: data,
    });
  }
}

export type WriteOptions = { importBatchId?: string };

/** Legt einen Artikel innerhalb einer Transaktion an (von UI/API und Import genutzt). */
export async function insertProduct(
  tx: Tx,
  ctx: ServiceContext,
  fields: ProductFields,
  refs: ResolvedRefs,
  options: WriteOptions = {},
): Promise<string> {
  const quality = qualityFor(fields);
  const product = await tx.product.create({
    data: { organizationId: ctx.organizationId, ...productData(fields, quality), createdById: ctx.userId, updatedById: ctx.userId },
    select: { id: true },
  });
  await writeDependents(tx, ctx.organizationId, product.id, fields);
  const snapshot = buildSnapshot(fields, refs);
  await tx.auditLog.create({
    data: {
      organizationId: ctx.organizationId,
      entityType: "Product",
      entityId: product.id,
      action: options.importBatchId ? "IMPORT_CREATE" : "CREATE",
      changes: Object.fromEntries(Object.entries(snapshot).map(([k, v]) => [k, { old: null, new: v }])) as Prisma.InputJsonValue,
      userId: ctx.userId,
      userName: ctx.userName,
      importBatchId: options.importBatchId ?? null,
    },
  });
  return product.id;
}

/**
 * Aktualisiert einen Artikel mit optimistischer Sperre. Gibt false zurück, wenn sich nichts geändert hat.
 * Wirft ConflictError, wenn der Artikel zwischenzeitlich von jemand anderem geändert wurde.
 */
export async function updateProductTx(
  tx: Tx,
  ctx: ServiceContext,
  existing: ProductWithDetails,
  expectedVersion: number,
  fields: ProductFields,
  refs: ResolvedRefs,
  options: WriteOptions = {},
): Promise<boolean> {
  const before = buildSnapshot(toProductFields(existing), refsFromProduct(existing));
  const after = buildSnapshot(fields, refs);
  const changes = diffSnapshots(before, after);
  if (Object.keys(changes).length === 0) {
    if (existing.version !== expectedVersion) throw staleError();
    return false;
  }

  const quality = qualityFor(fields);
  const updated = await tx.product.updateMany({
    where: { id: existing.id, organizationId: ctx.organizationId, version: expectedVersion },
    data: { ...productData(fields, quality), version: { increment: 1 }, updatedById: ctx.userId },
  });
  if (updated.count === 0) throw staleError();

  await writeDependents(tx, ctx.organizationId, existing.id, fields);
  const onlyStatus = Object.keys(changes).length === 1 && "status" in changes;
  await tx.auditLog.create({
    data: {
      organizationId: ctx.organizationId,
      entityType: "Product",
      entityId: existing.id,
      action: options.importBatchId ? "IMPORT_UPDATE" : onlyStatus ? "STATUS_CHANGE" : "UPDATE",
      changes: changes as Prisma.InputJsonValue,
      userId: ctx.userId,
      userName: ctx.userName,
      importBatchId: options.importBatchId ?? null,
    },
  });
  return true;
}

function staleError() {
  return new ConflictError(
    "Der Artikel wurde zwischenzeitlich von jemand anderem geändert. Bitte neu laden und die Änderung erneut vornehmen.",
    { reason: "STALE_VERSION" },
  );
}

function parseOrThrow<T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: import("zod").ZodError } }, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", zodToFieldErrors(result.error));
  return result.data;
}

function throwIfErrors(errors: FieldErrors) {
  if (Object.keys(errors).length) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", errors);
}

const AUTO_NUMBER_PLACEHOLDER = "AUTO";

function isBlankArticleNumber(input: unknown): boolean {
  if (!input || typeof input !== "object") return false;
  const value = (input as Record<string, unknown>).articleNumber;
  return value === undefined || value === null || (typeof value === "string" && value.trim() === "");
}

export async function createProduct(ctx: ServiceContext, input: unknown): Promise<ProductDetail> {
  requirePermission(ctx, "product.create");
  // Leere Artikelnummer: Das System vergibt die nächste freie Nummer (Entscheidung E4).
  const autoNumber = isBlankArticleNumber(input);
  const fields = parseOrThrow(productCreateSchema, autoNumber ? { ...(input as object), articleNumber: AUTO_NUMBER_PLACEHOLDER } : input);
  if (fields.status !== "DRAFT" && fields.status !== "ACTIVE") {
    throw new ValidationError("Neue Artikel können nur „In Anlage“ oder „Aktiv“ angelegt werden.", { status: ["Ungültiger Anfangsstatus."] });
  }
  throwIfErrors(crossFieldErrors(fields));
  const lookups = await loadLookups(ctx.organizationId);
  const { refs, errors } = resolveRefsFromLookups(lookups, fields);
  throwIfErrors(errors);
  const uniqueness = await uniquenessErrors(db, ctx.organizationId, fields, null);
  if (autoNumber) delete uniqueness.articleNumber;
  throwIfErrors(uniqueness);

  const id = await db.$transaction(async (tx) => {
    const finalFields = autoNumber ? { ...fields, articleNumber: await nextArticleNumber(tx, ctx.organizationId) } : fields;
    return insertProduct(tx, ctx, finalFields, refs!);
  });
  return getProduct(ctx, id);
}

export async function updateProduct(ctx: ServiceContext, id: string, input: unknown): Promise<ProductDetail> {
  requirePermission(ctx, "product.update");
  const { version, ...fields } = parseOrThrow(productUpdateSchema, input);
  throwIfErrors(crossFieldErrors(fields));

  const existing = await db.product.findFirst({ where: { id, organizationId: ctx.organizationId }, include: detailInclude });
  if (!existing) throw new NotFoundError("Artikel nicht gefunden.");
  if (existing.status !== fields.status) requirePermission(ctx, "product.status");

  const lookups = await loadLookups(ctx.organizationId);
  const { refs, errors } = resolveRefsFromLookups(lookups, fields);
  throwIfErrors(errors);
  throwIfErrors(await uniquenessErrors(db, ctx.organizationId, fields, id));

  await db.$transaction((tx) => updateProductTx(tx, ctx, existing, version, fields, refs!));
  return getProduct(ctx, id);
}

/** Für den Import: lädt bestehende Artikel samt Details in einem Schritt. */
export async function findProductsByArticleNumbers(client: Tx | typeof db, organizationId: string, numbers: string[]) {
  return client.product.findMany({ where: { organizationId, articleNumber: { in: numbers } }, include: detailInclude });
}

export { detailInclude };
export type { ProductWithDetails };
