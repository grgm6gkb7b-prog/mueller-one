import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { NotFoundError } from "@/server/errors";
import { basePrice, computeCost, type CostBreakdown, type RoundingRule } from "./calc";
import { BASE_PRICE_UNIT_LABELS, type BasePriceUnit } from "./calc";
import { pickPrice, type PriceCandidate, type ResolvedPrice } from "./resolve";
import type { LabelData } from "@/modules/labels/layout";

/**
 * Gemeinsame Datenzugriffe des Preismanagements (ohne Berechtigungsprüfung – die erfolgt in
 * den aufrufenden Services). Wird von Pricing, Label Studio und dem Preis-Scheduler genutzt.
 */
export type Tx = Prisma.TransactionClient;
export type Client = Tx | typeof db;

export const CENTRAL_LIST_CODE = "ZENTRAL";

// ─────────────────────────────────────────────────────────────
// Einrichtung: Preislisten und Einstellungen
// ─────────────────────────────────────────────────────────────

/** Legt fehlende Preislisten (zentral + je aktivem Markt) und die Einstellungen an. Idempotent. */
export async function ensurePricingSetup(organizationId: string, client: Client = db) {
  await client.priceList.upsert({
    where: { organizationId_code: { organizationId, code: CENTRAL_LIST_CODE } },
    create: { organizationId, code: CENTRAL_LIST_CODE, name: "Zentrale Preise", scope: "CENTRAL" },
    update: {},
  });
  const stores = await client.store.findMany({ where: { organizationId, isActive: true } });
  for (const s of stores) {
    const code = `MARKT-${s.code}`;
    const existing = await client.priceList.findFirst({ where: { storeId: s.id } });
    if (!existing) {
      await client.priceList.upsert({
        where: { organizationId_code: { organizationId, code } },
        create: { organizationId, code, name: `Lokale Preise ${s.name}`, scope: "STORE", storeId: s.id },
        update: {},
      });
    }
  }
  await client.pricingSettings.upsert({ where: { organizationId }, create: { organizationId }, update: {} });
}

export type PriceListInfo = { id: string; code: string; name: string; scope: "CENTRAL" | "STORE"; storeId: string | null };

export async function loadPriceLists(organizationId: string, client: Client = db): Promise<{ central: PriceListInfo; lists: PriceListInfo[] }> {
  let lists = await client.priceList.findMany({ where: { organizationId, isActive: true }, orderBy: [{ scope: "asc" }, { code: "asc" }] });
  if (!lists.some((l) => l.scope === "CENTRAL")) {
    await ensurePricingSetup(organizationId, client);
    lists = await client.priceList.findMany({ where: { organizationId, isActive: true }, orderBy: [{ scope: "asc" }, { code: "asc" }] });
  }
  const mapped = lists.map((l) => ({ id: l.id, code: l.code, name: l.name, scope: l.scope, storeId: l.storeId }));
  return { central: mapped.find((l) => l.scope === "CENTRAL")!, lists: mapped };
}

export type SettingsValues = {
  approvalThresholdPercent: string;
  approvalAlways: boolean;
  defaultTargetMarginPercent: string;
  defaultMinMarginPercent: string;
  roundingRule: RoundingRule;
  autoLabelJobs: boolean;
  defaultLabelTemplateId: string | null;
  updatedAt: string | null;
};

export async function loadSettings(organizationId: string, client: Client = db): Promise<SettingsValues> {
  let s = await client.pricingSettings.findUnique({ where: { organizationId } });
  if (!s) {
    await ensurePricingSetup(organizationId, client);
    s = await client.pricingSettings.findUniqueOrThrow({ where: { organizationId } });
  }
  return {
    approvalThresholdPercent: dec(s.approvalThresholdPercent)!,
    approvalAlways: s.approvalAlways,
    defaultTargetMarginPercent: dec(s.defaultTargetMarginPercent)!,
    defaultMinMarginPercent: dec(s.defaultMinMarginPercent)!,
    roundingRule: s.roundingRule,
    autoLabelJobs: s.autoLabelJobs,
    defaultLabelTemplateId: s.defaultLabelTemplateId,
    updatedAt: s.updatedAt.toISOString(),
  };
}

export function dec(v: Prisma.Decimal | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  const s = v.toString();
  if (!s.includes(".")) return s;
  return s.replace(/0+$/, "").replace(/\.$/, "");
}

// ─────────────────────────────────────────────────────────────
// Kalkulationsgrundlage eines Artikels
// ─────────────────────────────────────────────────────────────

export const pricingProductInclude = {
  taxCode: true,
  baseUnit: true,
  salesUnit: true,
  purchaseUnit: true,
  unitConversions: true,
  barcodes: { where: { isPrimary: true } },
  pricing: true,
  supplierProducts: { where: { isActive: true }, include: { supplier: true }, orderBy: [{ isPreferred: "desc" }, { createdAt: "asc" }] },
} satisfies Prisma.ProductInclude;

export type PricingProduct = Prisma.ProductGetPayload<{ include: typeof pricingProductInclude }>;

export type SupplierCost = {
  supplierId: string;
  supplierLabel: string;
  supplierArticleNumber: string | null;
  isPreferred: boolean;
  unitFactor: string;
  listPurchasePrice: string | null;
  discountPercent: string | null;
  freightCostAmount: string | null;
  freightCostPercent: string | null;
  backendDiscountPercent: string | null;
  cost: CostBreakdown | null;
};

/**
 * Einkaufspreise und Bezugskosten beziehen sich – wie in Artikelstamm und Import seit Phase 1 –
 * auf die Basiseinheit des Artikels (Annahme A11, docs/00). Die Umrechnung von Preisen je
 * Einkaufs-/Preiseinheit (z. B. DATANORM-Preiseinheit 100) folgt mit den Lieferantenkonditionen in Phase 4.
 */
export function supplierCosts(p: PricingProduct): SupplierCost[] {
  const factor = "1";
  return p.supplierProducts.map((sp) => {
    const list = dec(sp.listPurchasePrice);
    return {
      supplierId: sp.supplierId,
      supplierLabel: `${sp.supplier.supplierNumber} ${sp.supplier.name}`,
      supplierArticleNumber: sp.supplierArticleNumber,
      isPreferred: sp.isPreferred,
      unitFactor: factor,
      listPurchasePrice: list,
      discountPercent: dec(sp.discountPercent),
      freightCostAmount: dec(sp.freightCostAmount),
      freightCostPercent: dec(sp.freightCostPercent),
      backendDiscountPercent: dec(sp.backendDiscountPercent),
      cost:
        list === null
          ? null
          : computeCost({
              listPrice: list,
              unitFactor: factor,
              discountPercent: dec(sp.discountPercent),
              freightCostAmount: dec(sp.freightCostAmount),
              freightCostPercent: dec(sp.freightCostPercent),
              backendDiscountPercent: dec(sp.backendDiscountPercent),
            }),
    };
  });
}

/** Kalkulationsbasis: Hauptlieferant, sonst erster aktiver Lieferant mit Einkaufspreis. */
export function costBasis(costs: SupplierCost[]): SupplierCost | null {
  return costs.find((c) => c.isPreferred && c.cost) ?? costs.find((c) => c.cost) ?? null;
}

export type EffectiveParams = {
  targetMarginPercent: string;
  minMarginPercent: string;
  minPriceGross: string | null;
  contentQuantity: string | null;
  contentUnit: BasePriceUnit | null;
  targetIsDefault: boolean;
  minIsDefault: boolean;
};

export function effectiveParams(p: PricingProduct, settings: SettingsValues): EffectiveParams {
  return {
    targetMarginPercent: dec(p.pricing?.targetMarginPercent) ?? settings.defaultTargetMarginPercent,
    minMarginPercent: dec(p.pricing?.minMarginPercent) ?? settings.defaultMinMarginPercent,
    minPriceGross: dec(p.pricing?.minPriceGross),
    contentQuantity: dec(p.pricing?.contentQuantity),
    contentUnit: (p.pricing?.contentUnit as BasePriceUnit | null) ?? null,
    targetIsDefault: p.pricing?.targetMarginPercent == null,
    minIsDefault: p.pricing?.minMarginPercent == null,
  };
}

export async function loadPricingProduct(organizationId: string, productId: string, client: Client = db): Promise<PricingProduct> {
  if (!/^[0-9a-f-]{36}$/i.test(productId)) throw new NotFoundError("Artikel nicht gefunden.");
  const p = await client.product.findFirst({ where: { id: productId, organizationId }, include: pricingProductInclude });
  if (!p) throw new NotFoundError("Artikel nicht gefunden.");
  return p;
}

// ─────────────────────────────────────────────────────────────
// Preise lesen und auflösen
// ─────────────────────────────────────────────────────────────

export type PriceRow = Prisma.PriceGetPayload<object>;
export type Candidate = PriceCandidate & { row: PriceRow };

export function toCandidate(row: PriceRow): Candidate {
  return {
    id: row.id,
    priceListId: row.priceListId,
    type: row.type,
    status: row.status,
    grossPrice: dec(row.grossPrice)!,
    effectiveFrom: row.effectiveFrom,
    validTo: row.validTo,
    createdAt: row.createdAt,
    row,
  };
}

/** Lädt freigegebene Preise der Artikel für die angegebenen Listen und bestimmt den gültigen Preis. */
export async function resolvePrices(
  organizationId: string,
  productIds: string[],
  at: Date,
  lists: { centralId: string; storeListId?: string | null; excludePriceId?: string },
  client: Client = db,
): Promise<Map<string, ResolvedPrice<Candidate>>> {
  const listIds = [lists.centralId, ...(lists.storeListId ? [lists.storeListId] : [])];
  const rows = productIds.length
    ? await client.price.findMany({
        where: {
          organizationId,
          productId: { in: productIds },
          priceListId: { in: listIds },
          status: "APPROVED",
          effectiveFrom: { lte: at },
          OR: [{ validTo: null }, { validTo: { gt: at } }],
          ...(lists.excludePriceId ? { NOT: { id: lists.excludePriceId } } : {}),
        },
      })
    : [];
  const byProduct = new Map<string, Candidate[]>();
  for (const r of rows) {
    const list = byProduct.get(r.productId) ?? [];
    list.push(toCandidate(r));
    byProduct.set(r.productId, list);
  }
  const result = new Map<string, ResolvedPrice<Candidate>>();
  for (const id of productIds) result.set(id, pickPrice(byProduct.get(id) ?? [], at, lists.centralId, lists.storeListId ?? null));
  return result;
}

/** Zentrale Preisliste oder die Liste eines Marktes: liefert die IDs für resolvePrices. */
export function listContext(list: PriceListInfo, central: PriceListInfo) {
  return { centralId: central.id, storeListId: list.scope === "STORE" ? list.id : null };
}

// ─────────────────────────────────────────────────────────────
// Etiketteninhalt
// ─────────────────────────────────────────────────────────────

export function unitLabel(p: Pick<PricingProduct, "salesUnit" | "baseUnit">): string {
  return (p.salesUnit ?? p.baseUnit).name;
}

export function basePriceText(gross: string, contentQuantity: string | null, contentUnit: BasePriceUnit | null): string | null {
  if (!contentQuantity || !contentUnit) return null;
  const value = basePrice(gross, contentQuantity);
  return `1 ${BASE_PRICE_UNIT_LABELS[contentUnit]} = ${value.replace(".", ",")} €`;
}

export function buildLabelData(p: PricingProduct, price: Pick<PriceRow, "grossPrice" | "type" | "validTo"> & { effectiveFrom: Date | null; validFrom: Date }, listName: string | null): LabelData {
  const gross = dec(price.grossPrice)!;
  return {
    productId: p.id,
    articleNumber: p.articleNumber,
    name: p.name,
    gtin: p.barcodes[0]?.code ?? null,
    unitLabel: unitLabel(p),
    grossPrice: gross,
    basePriceText: basePriceText(gross, dec(p.pricing?.contentQuantity), (p.pricing?.contentUnit as BasePriceUnit | null) ?? null),
    isPromotion: price.type === "PROMOTION",
    validFrom: (price.effectiveFrom ?? price.validFrom).toISOString(),
    validTo: price.validTo ? price.validTo.toISOString() : null,
    priceListName: listName,
  };
}

/** Kalendertag in Europe/Berlin als DATE-Wert (für Stichtage). */
export function berlinDate(at: Date): Date {
  const s = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  return new Date(`${s}T00:00:00.000Z`);
}
