import { describe, expect, it } from "vitest";
import { computeQuality, QUALITY_RULES, type QualityInput } from "./quality";

const complete: QualityInput = {
  status: "ACTIVE",
  assortmentType: "CORE",
  shortDescription: "Kurz",
  longDescription: "Lang",
  brand: "ProFix",
  manufacturer: "ProFix",
  manufacturerArticleNumber: "PF-1",
  gtin: "4006381333931",
  additionalBarcodes: [],
  categoryId: "c",
  taxCodeId: "t",
  season: null,
  minStock: "5",
  safetyStock: "2",
  targetStock: "20",
  replenishmentDays: 5,
  suppliers: [{ isPreferred: true, listPurchasePrice: "9.99" }],
};

const codes = (i: QualityInput) => computeQuality(i).issues.map((x) => x.code);

describe("Data Quality Score", () => {
  it("vergibt 100 Punkte für vollständige, widerspruchsfreie Stammdaten", () => {
    expect(computeQuality(complete)).toEqual({ score: 100, issues: [] });
  });

  it("erkennt fehlende Pflichtangaben", () => {
    const r = computeQuality({ ...complete, gtin: null, categoryId: null, taxCodeId: null });
    expect(r.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["MISSING_GTIN", "MISSING_CATEGORY", "MISSING_TAX_CODE", "ACTIVE_WITHOUT_SALES_BASICS"]));
    expect(r.score).toBe(100 - 15 - 15 - 15 - 5);
  });

  it("erkennt widersprüchliche Bestandsparameter", () => {
    expect(codes({ ...complete, minStock: "30", targetStock: "20" })).toContain("MIN_STOCK_ABOVE_TARGET");
    expect(codes({ ...complete, safetyStock: "25", targetStock: "20" })).toContain("SAFETY_STOCK_ABOVE_TARGET");
  });

  it("vergleicht Dezimalwerte numerisch, nicht als Text", () => {
    expect(codes({ ...complete, minStock: "9", targetStock: "10" })).not.toContain("MIN_STOCK_ABOVE_TARGET");
  });

  it("erkennt Saisonartikel ohne Saisonkennzeichen", () => {
    expect(codes({ ...complete, assortmentType: "SEASONAL" })).toContain("SEASONAL_WITHOUT_SEASON");
    expect(codes({ ...complete, assortmentType: "SEASONAL", season: "Frühjahr" })).not.toContain("SEASONAL_WITHOUT_SEASON");
  });

  it("erkennt ungültige weitere Barcodes mit GTIN-Länge", () => {
    expect(codes({ ...complete, additionalBarcodes: ["4006381333932"] })).toContain("INVALID_ADDITIONAL_BARCODE");
    expect(codes({ ...complete, additionalBarcodes: ["INT-4711"] })).not.toContain("INVALID_ADDITIONAL_BARCODE");
  });

  it("bewertet fehlenden Lieferanten und fehlenden EK getrennt", () => {
    expect(codes({ ...complete, suppliers: [] })).toEqual(["MISSING_SUPPLIER"]);
    expect(codes({ ...complete, suppliers: [{ isPreferred: true, listPurchasePrice: null }] })).toEqual(["MISSING_PURCHASE_PRICE"]);
  });

  it("verlangt bei Sonderbeschaffung keine Bestandsparameter", () => {
    expect(codes({ ...complete, assortmentType: "SPECIAL_ORDER", minStock: null, targetStock: null })).not.toContain("MISSING_STOCK_PARAMETERS");
  });

  it("fällt nie unter 0", () => {
    const worst: QualityInput = {
      ...complete,
      status: "ACTIVE",
      assortmentType: "SEASONAL",
      shortDescription: null,
      longDescription: null,
      brand: null,
      manufacturer: null,
      manufacturerArticleNumber: null,
      gtin: null,
      additionalBarcodes: ["4006381333932"],
      categoryId: null,
      taxCodeId: null,
      minStock: "50",
      safetyStock: "60",
      targetStock: "10",
      replenishmentDays: null,
      suppliers: [],
    };
    expect(computeQuality(worst).score).toBe(0);
  });

  it("hat eindeutige Regelcodes", () => {
    const all = QUALITY_RULES.map((r) => r.code);
    expect(new Set(all).size).toBe(all.length);
  });
});
