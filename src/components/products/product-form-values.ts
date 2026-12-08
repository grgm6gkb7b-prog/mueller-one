import type { Lookups } from "@/modules/products/service";

/** Umwandlung API-Felder ⇄ Formularwerte (auch serverseitig nutzbar, daher kein Client-Modul). */
export type SupplierRow = {
  supplierId: string;
  supplierArticleNumber: string;
  isPreferred: boolean;
  listPurchasePrice: string;
  minOrderQuantity: string;
  leadTimeDays: string;
};

export type FormValues = {
  articleNumber: string;
  name: string;
  shortDescription: string;
  longDescription: string;
  brand: string;
  manufacturer: string;
  manufacturerArticleNumber: string;
  gtin: string;
  additionalBarcodes: string;
  categoryId: string;
  taxCodeId: string;
  baseUnitId: string;
  salesUnitId: string;
  purchaseUnitId: string;
  purchaseUnitFactor: string;
  packagingQuantity: string;
  status: string;
  assortmentType: string;
  season: string;
  serialNumberRequired: boolean;
  depositRequired: boolean;
  depositAmount: string;
  minStock: string;
  safetyStock: string;
  targetStock: string;
  replenishmentDays: string;
  defaultLocation: string;
  abcClass: string;
  xyzClass: string;
  suppliers: SupplierRow[];
};

type ApiFields = Record<string, unknown> & { suppliers?: Record<string, unknown>[]; additionalBarcodes?: string[] };

const s = (v: unknown) => (v === null || v === undefined ? "" : String(v).replace(".", ","));
const t = (v: unknown) => (v === null || v === undefined ? "" : String(v));

export function toFormValues(f: ApiFields | null, lookups: Lookups): FormValues {
  const stk = lookups.units.find((u) => u.code === "STK")?.id ?? lookups.units[0]?.id ?? "";
  return {
    articleNumber: t(f?.articleNumber),
    name: t(f?.name),
    shortDescription: t(f?.shortDescription),
    longDescription: t(f?.longDescription),
    brand: t(f?.brand),
    manufacturer: t(f?.manufacturer),
    manufacturerArticleNumber: t(f?.manufacturerArticleNumber),
    gtin: t(f?.gtin),
    additionalBarcodes: (f?.additionalBarcodes ?? []).join("\n"),
    categoryId: t(f?.categoryId),
    taxCodeId: f ? t(f.taxCodeId) : lookups.taxCodes.find((x) => x.key === "1")?.id ?? "",
    baseUnitId: f ? t(f.baseUnitId) : stk,
    salesUnitId: t(f?.salesUnitId),
    purchaseUnitId: t(f?.purchaseUnitId),
    purchaseUnitFactor: s(f?.purchaseUnitFactor),
    packagingQuantity: s(f?.packagingQuantity),
    status: t(f?.status) || "DRAFT",
    assortmentType: t(f?.assortmentType) || "CORE",
    season: t(f?.season),
    serialNumberRequired: Boolean(f?.serialNumberRequired),
    depositRequired: Boolean(f?.depositRequired),
    depositAmount: s(f?.depositAmount),
    minStock: s(f?.minStock),
    safetyStock: s(f?.safetyStock),
    targetStock: s(f?.targetStock),
    replenishmentDays: t(f?.replenishmentDays),
    defaultLocation: t(f?.defaultLocation),
    abcClass: t(f?.abcClass),
    xyzClass: t(f?.xyzClass),
    suppliers: (f?.suppliers ?? []).map((x) => ({
      supplierId: t(x.supplierId),
      supplierArticleNumber: t(x.supplierArticleNumber),
      isPreferred: Boolean(x.isPreferred),
      listPurchasePrice: s(x.listPurchasePrice),
      minOrderQuantity: s(x.minOrderQuantity),
      leadTimeDays: t(x.leadTimeDays),
    })),
  };
}

