import { describe, expect, it } from "vitest";
import { crossFieldErrors, productFieldsSchema, zodToFieldErrors } from "./schema";

const unit = "0190f2a0-0000-7000-8000-000000000001";
const other = "0190f2a0-0000-7000-8000-000000000002";
const base = { articleNumber: "100001", name: "Akku-Bohrschrauber", baseUnitId: unit };

const errorsOf = (input: object) => {
  const r = productFieldsSchema.safeParse(input);
  return r.success ? {} : zodToFieldErrors(r.error);
};

describe("Artikelvalidierung", () => {
  it("akzeptiert Minimaldaten und setzt Standardwerte", () => {
    const r = productFieldsSchema.parse(base);
    expect(r.status).toBe("DRAFT");
    expect(r.assortmentType).toBe("CORE");
    expect(r.gtin).toBeNull();
    expect(r.suppliers).toEqual([]);
  });

  it("meldet fehlende Pflichtfelder auf Deutsch", () => {
    const e = errorsOf({ baseUnitId: unit });
    expect(e.articleNumber?.[0]).toMatch(/Artikelnummer/);
    expect(e.name?.[0]).toMatch(/Artikelbezeichnung/);
  });

  it("lehnt Leerzeichen in Artikelnummern ab", () => {
    expect(errorsOf({ ...base, articleNumber: "100 001" }).articleNumber).toBeDefined();
  });

  it("lehnt ungültige GTIN ab und normalisiert gültige", () => {
    expect(errorsOf({ ...base, gtin: "4006381333932" }).gtin?.[0]).toMatch(/Prüfziffer/);
    expect(productFieldsSchema.parse({ ...base, gtin: "4006381 333931" }).gtin).toBe("4006381333931");
  });

  it("versteht deutsche Dezimalschreibweise und begrenzt Nachkommastellen", () => {
    expect(productFieldsSchema.parse({ ...base, minStock: "12,5" }).minStock).toBe("12.5");
    expect(productFieldsSchema.parse({ ...base, minStock: 3 }).minStock).toBe("3");
    expect(errorsOf({ ...base, minStock: "1,2345" }).minStock).toBeDefined();
    expect(errorsOf({ ...base, minStock: "-1" }).minStock).toBeDefined();
    expect(errorsOf({ ...base, packagingQuantity: "0" }).packagingQuantity).toBeDefined();
    expect(errorsOf({ ...base, minStock: "1.000,5" }).minStock).toBeDefined();
  });

  it("trennt weitere Barcodes an Zeilenumbruch, Komma und Semikolon und entfernt Dubletten", () => {
    expect(productFieldsSchema.parse({ ...base, additionalBarcodes: "A1\nB2;A1, C3" }).additionalBarcodes).toEqual(["A1", "B2", "C3"]);
  });

  it("verhindert doppelte Lieferanten und mehrere Hauptlieferanten", () => {
    const sup = (isPreferred: boolean, id = other) => ({ supplierId: id, isPreferred, supplierArticleNumber: null, listPurchasePrice: null, minOrderQuantity: null, leadTimeDays: null });
    expect(errorsOf({ ...base, suppliers: [sup(true), sup(false)] }).suppliers?.[0]).toMatch(/nur einmal/);
    expect(errorsOf({ ...base, suppliers: [sup(true), sup(true, unit)] }).suppliers?.[0]).toMatch(/Hauptlieferant/);
  });

  it("prüft feldübergreifende Regeln", () => {
    const p = (o: object) => crossFieldErrors(productFieldsSchema.parse({ ...base, ...o }));
    expect(p({ purchaseUnitId: other }).purchaseUnitFactor).toBeDefined();
    expect(p({ purchaseUnitId: other, purchaseUnitFactor: "40" })).toEqual({});
    expect(p({ purchaseUnitId: unit, purchaseUnitFactor: "5" }).purchaseUnitFactor).toBeDefined();
    expect(p({ depositAmount: "0,25" }).depositAmount).toBeDefined();
    expect(p({ depositRequired: true, depositAmount: "0,25" })).toEqual({});
    expect(p({ gtin: "4006381333931", additionalBarcodes: ["4006381333931"] }).additionalBarcodes).toBeDefined();
  });
});
