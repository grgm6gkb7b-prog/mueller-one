import { detectGtinType, isValidGtin } from "./gtin";

/**
 * Data Quality Score für Artikelstammdaten.
 *
 * Score = 100 − Summe der Gewichte aller gefundenen Probleme (minimal 0).
 * Die Regeln und Gewichte sind in docs/08-artikelmanagement.md dokumentiert.
 * Der Score wird bei jeder Speicherung serverseitig neu berechnet und gespeichert,
 * damit er filter- und sortierbar ist.
 */
export type QualitySeverity = "error" | "warning" | "info";

export type QualityIssue = {
  code: string;
  field: string;
  severity: QualitySeverity;
  weight: number;
  message: string;
};

export type QualityInput = {
  status: string;
  assortmentType: string;
  shortDescription: string | null;
  longDescription: string | null;
  brand: string | null;
  manufacturer: string | null;
  manufacturerArticleNumber: string | null;
  gtin: string | null;
  additionalBarcodes: string[];
  categoryId: string | null;
  taxCodeId: string | null;
  season: string | null;
  minStock: string | null;
  safetyStock: string | null;
  targetStock: string | null;
  replenishmentDays: number | null;
  suppliers: { listPurchasePrice: string | null; isPreferred: boolean }[];
};

type Rule = {
  code: string;
  field: string;
  severity: QualitySeverity;
  weight: number;
  message: string;
  test: (p: QualityInput) => boolean;
};

const num = (v: string | null) => (v === null ? null : Number(v));

const RULES: Rule[] = [
  // Fehlende Pflichtangaben für den Verkauf
  { code: "MISSING_GTIN", field: "gtin", severity: "warning", weight: 15, message: "Keine GTIN/EAN hinterlegt – Artikel ist an der Kasse nicht scanbar.", test: (p) => !p.gtin },
  { code: "MISSING_CATEGORY", field: "categoryId", severity: "warning", weight: 15, message: "Keine Warengruppe zugeordnet.", test: (p) => !p.categoryId },
  { code: "MISSING_TAX_CODE", field: "taxCodeId", severity: "warning", weight: 15, message: "Kein Steuerschlüssel hinterlegt.", test: (p) => !p.taxCodeId },
  // Beschreibende Daten
  { code: "MISSING_SHORT_DESCRIPTION", field: "shortDescription", severity: "info", weight: 5, message: "Kurzbeschreibung fehlt.", test: (p) => !p.shortDescription },
  { code: "MISSING_LONG_DESCRIPTION", field: "longDescription", severity: "info", weight: 5, message: "Langbeschreibung fehlt.", test: (p) => !p.longDescription },
  { code: "MISSING_BRAND_OR_MANUFACTURER", field: "brand", severity: "info", weight: 5, message: "Weder Marke noch Hersteller angegeben.", test: (p) => !p.brand && !p.manufacturer },
  { code: "MISSING_MANUFACTURER_ARTICLE_NUMBER", field: "manufacturerArticleNumber", severity: "info", weight: 5, message: "Herstellerartikelnummer fehlt.", test: (p) => !p.manufacturerArticleNumber },
  // Beschaffung
  { code: "MISSING_SUPPLIER", field: "suppliers", severity: "warning", weight: 10, message: "Kein Lieferant zugeordnet.", test: (p) => p.suppliers.length === 0 },
  {
    code: "MISSING_PURCHASE_PRICE",
    field: "suppliers",
    severity: "warning",
    weight: 5,
    message: "Für den Hauptlieferanten ist kein Einkaufspreis hinterlegt.",
    test: (p) => {
      if (p.suppliers.length === 0) return false; // bereits durch MISSING_SUPPLIER bewertet
      const main = p.suppliers.find((s) => s.isPreferred) ?? p.suppliers[0];
      return !main.listPurchasePrice;
    },
  },
  {
    code: "MISSING_STOCK_PARAMETERS",
    field: "minStock",
    severity: "info",
    weight: 5,
    message: "Mindest- und Zielbestand fehlen (Disposition nicht möglich).",
    test: (p) => p.assortmentType !== "SPECIAL_ORDER" && (p.minStock === null || p.targetStock === null),
  },
  {
    code: "MISSING_REPLENISHMENT_DAYS",
    field: "replenishmentDays",
    severity: "info",
    weight: 5,
    message: "Wiederbeschaffungszeit fehlt.",
    test: (p) => p.replenishmentDays === null,
  },
  // Ungültige Daten
  {
    code: "INVALID_ADDITIONAL_BARCODE",
    field: "additionalBarcodes",
    severity: "error",
    weight: 5,
    message: "Ein weiterer Barcode sieht wie eine GTIN aus, hat aber eine falsche Prüfziffer.",
    test: (p) => p.additionalBarcodes.some((b) => detectGtinType(b) !== null && !isValidGtin(b)),
  },
  // Widersprüchliche Daten
  {
    code: "MIN_STOCK_ABOVE_TARGET",
    field: "minStock",
    severity: "error",
    weight: 5,
    message: "Mindestbestand ist größer als der Zielbestand.",
    test: (p) => num(p.minStock) !== null && num(p.targetStock) !== null && num(p.minStock)! > num(p.targetStock)!,
  },
  {
    code: "SAFETY_STOCK_ABOVE_TARGET",
    field: "safetyStock",
    severity: "error",
    weight: 5,
    message: "Sicherheitsbestand ist größer als der Zielbestand.",
    test: (p) => num(p.safetyStock) !== null && num(p.targetStock) !== null && num(p.safetyStock)! > num(p.targetStock)!,
  },
  {
    code: "SEASONAL_WITHOUT_SEASON",
    field: "season",
    severity: "error",
    weight: 5,
    message: "Saisonsortiment ohne Saisonkennzeichen.",
    test: (p) => p.assortmentType === "SEASONAL" && !p.season,
  },
  {
    code: "ACTIVE_WITHOUT_SALES_BASICS",
    field: "status",
    severity: "error",
    weight: 5,
    message: "Artikel ist aktiv, aber Steuerschlüssel oder Warengruppe fehlen.",
    test: (p) => p.status === "ACTIVE" && (!p.taxCodeId || !p.categoryId),
  },
];

export function computeQuality(input: QualityInput): { score: number; issues: QualityIssue[] } {
  const issues: QualityIssue[] = RULES.filter((r) => r.test(input)).map(({ test: _test, ...rest }) => rest);
  const penalty = issues.reduce((sum, i) => sum + i.weight, 0);
  return { score: Math.max(0, 100 - penalty), issues };
}

export const QUALITY_RULES = RULES.map(({ test: _test, ...rest }) => rest);

export function qualityLevel(score: number): "good" | "medium" | "poor" {
  if (score >= 85) return "good";
  if (score >= 60) return "medium";
  return "poor";
}
