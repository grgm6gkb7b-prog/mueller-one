import { describe, expect, it } from "vitest";
import { baseQuantity, computeSuggestion, dailyDemand, lineHints, lineValue, netPurchasePrice, openQuantity, orderValue, roundOrderQuantity, type SuggestionInput } from "./calc";

const base: SuggestionInput = { free: "0", incoming: "0", minStock: null, safetyStock: null, targetStock: null, leadTimeDays: null, dailyDemand: "0", packSize: null, minOrderQuantity: null, decimals: 0 };
const s = (patch: Partial<SuggestionInput>) => computeSuggestion({ ...base, ...patch });

describe("Bestellmenge runden", () => {
  it("rundet auf volle Verpackungseinheiten auf, nie ab", () => {
    expect(roundOrderQuantity("41", { packSize: "40", minOrderQuantity: null, decimals: 0 }).toFixed(0)).toBe("80");
    expect(roundOrderQuantity("40", { packSize: "40", minOrderQuantity: null, decimals: 0 }).toFixed(0)).toBe("40");
    expect(roundOrderQuantity("0", { packSize: "40", minOrderQuantity: "10", decimals: 0 }).toFixed(0)).toBe("0");
  });
  it("hebt auf die Mindestbestellmenge an und rundet danach auf Verpackungseinheiten", () => {
    expect(roundOrderQuantity("3", { packSize: null, minOrderQuantity: "10", decimals: 0 }).toFixed(0)).toBe("10");
    expect(roundOrderQuantity("3", { packSize: "4", minOrderQuantity: "10", decimals: 0 }).toFixed(0)).toBe("12");
  });
  it("beachtet die Nachkommastellen der Einheit (Stück ganzzahlig, Meter mit 2 Stellen)", () => {
    expect(roundOrderQuantity("2.1", { packSize: null, minOrderQuantity: null, decimals: 0 }).toFixed(3)).toBe("3.000");
    expect(roundOrderQuantity("2.101", { packSize: null, minOrderQuantity: null, decimals: 2 }).toFixed(3)).toBe("2.110");
    expect(roundOrderQuantity("120", { packSize: "100", minOrderQuantity: null, decimals: 2 }).toFixed(3)).toBe("200.000");
  });
});

describe("Bestellvorschlag (Bestellpunktverfahren)", () => {
  it("löst bei Erreichen des Mindestbestands aus und füllt auf den Höchstbestand auf", () => {
    const r = s({ free: "15", minStock: "20", targetStock: "60" });
    expect(r).toMatchObject({ triggered: true, available: "15.000", reorderPoint: "20.000", target: "60.000", need: "45.000", quantity: "45.000" });
    expect(s({ free: "20", minStock: "20", targetStock: "60" }).triggered).toBe(true);
    expect(s({ free: "21", minStock: "20", targetStock: "60" })).toMatchObject({ triggered: false, quantity: "0.000" });
  });
  it("rechnet Ware im Zulauf als verfügbar (keine Doppelbestellung)", () => {
    expect(s({ free: "10", incoming: "40", minStock: "20", targetStock: "60" }).triggered).toBe(false);
    expect(s({ free: "5", incoming: "10", minStock: "20", targetStock: "60" })).toMatchObject({ available: "15.000", need: "45.000" });
  });
  it("berücksichtigt negativen freien Bestand", () => {
    expect(s({ free: "-4", minStock: "10", targetStock: "30" })).toMatchObject({ need: "34.000", quantity: "34.000" });
    expect(s({ free: "-1", minStock: "0" })).toMatchObject({ triggered: true, quantity: "1.000" });
  });
  it("rundet auf Palette und Mindestbestellmenge und begründet jeden Schritt", () => {
    const r = s({ free: "18", minStock: "40", targetStock: "200", packSize: "40", minOrderQuantity: "80" });
    expect(r).toMatchObject({ need: "182.000", quantity: "200.000" });
    expect(r.reasons.join(" ")).toMatch(/Verpackungseinheiten zu je 40/);
    expect(s({ free: "39", minStock: "40", targetStock: "45", minOrderQuantity: "80", packSize: "40" }).reasons.join(" ")).toMatch(/Mindestbestellmenge 80/);
  });
  it("leitet den Meldebestand ohne Mindestbestand aus Tagesbedarf, Lieferzeit und Sicherheitsbestand ab", () => {
    const r = s({ free: "10", safetyStock: "5", dailyDemand: "1.5", leadTimeDays: 7 });
    expect(r).toMatchObject({ reorderPoint: "16.000", target: "32.000", need: "22.000", quantity: "22.000" });
    expect(r.reasons.join(" ")).toMatch(/Sicherheitsbestand 5 \+ Tagesbedarf 1,5 × 7 Tage/);
  });
  it("disponiert nichts ohne Regeln", () => {
    const r = s({ free: "0" });
    expect(r).toMatchObject({ triggered: false, reorderPoint: null, quantity: "0.000" });
  });
  it("nimmt 2 × Meldebestand, wenn der Höchstbestand fehlt oder zu klein ist", () => {
    expect(s({ free: "2", minStock: "5", targetStock: "4" })).toMatchObject({ target: "10.000", quantity: "8.000" });
  });
});

describe("Bestellrechnung", () => {
  it("rechnet Bestellmenge × Faktor exakt und lehnt unzulässige Nachkommastellen ab", () => {
    expect(baseQuantity("2", "40", 0)).toBe("80.000");
    expect(baseQuantity("1.5", "40", 0)).toBe("60.000");
    expect(baseQuantity("0.5", "5", 0)).toBeNull();
    expect(baseQuantity("1.25", "1", 2)).toBe("1.250");
  });
  it("berechnet Positions- und Bestellwert auf Cent", () => {
    expect(lineValue("3", "4.2475")).toBe("12.74");
    expect(orderValue([{ quantity: "3", unitPrice: "4.2475" }, { quantity: "100", unitPrice: "0.62" }])).toBe("74.74");
  });
  it("leitet den Netto-EK aus Listen-EK und Sofortrabatt ab", () => {
    expect(netPurchasePrice("79.90", null)).toBe("79.9000");
    expect(netPurchasePrice("10", "12.5")).toBe("8.7500");
  });
  it("berechnet die offene Menge und den Tagesbedarf", () => {
    expect(openQuantity("40", "15")).toBe("25.000");
    expect(openQuantity("40", "45")).toBe("0.000");
    expect(dailyDemand("-45", 90)).toBe("0.500");
    expect(dailyDemand("10", 0)).toBe("0.000");
  });
  it("gibt Hinweise zu Mindestbestellmenge, Verpackungseinheit, Zuordnung und Preis", () => {
    const codes = lineHints({ quantity: "30", minOrderQuantity: "40", packSize: "40", linked: false, unitPrice: "4.00", condition: { price: "4.25", source: "LIST", nextTier: null } }).map((h) => h.code);
    expect(codes).toEqual(["NO_SUPPLIER_LINK", "BELOW_MOQ", "NOT_PACK_MULTIPLE", "PRICE_DEVIATION"]);
    expect(lineHints({ quantity: "80", minOrderQuantity: "40", packSize: "40", linked: true, unitPrice: "4.25", condition: { price: "4.2500", source: "LIST", nextTier: null } })).toEqual([]);
  });
  it("weist auf den Konditionspreis und die nächste Staffel hin", () => {
    const h = lineHints({ quantity: "80", minOrderQuantity: null, packSize: null, linked: true, unitPrice: "4.25", condition: { price: "4.0000", source: "CONDITION", nextTier: { minQuantity: "200.000", netPrice: "3.8000" } } });
    expect(h.map((x) => x.message)).toEqual(["Preis weicht vom gültigen Konditionspreis 4,00 € ab.", "Staffel: ab 200 gilt 3,80 €."]);
  });
});
