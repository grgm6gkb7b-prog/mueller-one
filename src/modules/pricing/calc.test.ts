import { describe, expect, it } from "vitest";
import {
  basePrice,
  computeCost,
  floorGross,
  grossToNet,
  marginPercent,
  marginToMarkup,
  markupPercent,
  markupToMargin,
  netFromMargin,
  netFromMarkup,
  netToGross,
  roundGross,
  suggestGross,
} from "./calc";
import { evaluatePrice, type EvaluateInput } from "./evaluate";

describe("Handelsspanne und Kalkulationsaufschlag", () => {
  it("unterscheidet Spanne (vom VK) und Aufschlag (vom Einstand) korrekt", () => {
    // Einstand 10 €, Netto-VK 12,50 € → Rohertrag 2,50 €
    expect(marginPercent("12.50", "10")).toBe("20.0000");
    expect(markupPercent("12.50", "10")).toBe("25.0000");
  });

  it("rechnet Spanne und Aufschlag ineinander um", () => {
    expect(marginToMarkup("20")).toBe("25.0000");
    expect(markupToMargin("25")).toBe("20.0000");
    expect(marginToMarkup("50")).toBe("100.0000");
    expect(markupToMargin("100")).toBe("50.0000");
  });

  it("ermittelt den VK aus Zielspanne bzw. Aufschlag", () => {
    expect(netFromMargin("10", "20")).toBe("12.5000");
    expect(netFromMarkup("10", "25")).toBe("12.5000");
    // Spanne 35 % auf 4,25 € Einstand
    expect(netFromMargin("4.25", "35")).toBe("6.5385");
  });

  it("lehnt Spannen ab 100 % ab", () => {
    expect(() => netFromMargin("10", "100")).toThrow(RangeError);
    expect(() => marginToMarkup("100")).toThrow(RangeError);
  });

  it("liefert null statt Division durch 0", () => {
    expect(marginPercent("0", "5")).toBeNull();
    expect(markupPercent("5", "0")).toBeNull();
  });

  it("erkennt negative Spannen", () => {
    expect(marginPercent("8", "10")).toBe("-25.0000");
    expect(markupPercent("8", "10")).toBe("-20.0000");
  });
});

describe("Umsatzsteuer", () => {
  it("rechnet brutto ↔ netto ohne Gleitkommafehler", () => {
    expect(grossToNet("11.90", "19")).toBe("10.0000");
    expect(grossToNet("5.99", "19")).toBe("5.0336");
    expect(grossToNet("3.99", "7")).toBe("3.7290");
    expect(netToGross("10", "19")).toBe("11.9000");
    expect(grossToNet("4.99", "0")).toBe("4.9900");
  });

  it("summiert 0,1 + 0,2 exakt (kein Float)", () => {
    expect(netToGross("0.3", "0")).toBe("0.3000");
    expect(computeCost({ listPrice: "0.3", freightCostAmount: "0" }).landedCost).toBe("0.3000");
  });
});

describe("Einkaufskalkulation", () => {
  it("rechnet Listen-EK → Netto-EK → Einstand → Netto-Netto", () => {
    const c = computeCost({ listPrice: "100", discountPercent: "10", freightCostAmount: "2", freightCostPercent: "5", backendDiscountPercent: "3" });
    expect(c.listPrice).toBe("100.0000");
    expect(c.discountAmount).toBe("10.0000");
    expect(c.netPurchasePrice).toBe("90.0000");
    expect(c.freightCost).toBe("6.5000"); // 2 € + 5 % von 90 €
    expect(c.landedCost).toBe("96.5000");
    expect(c.backendDiscountAmount).toBe("2.7000"); // 3 % von 90 €
    expect(c.netNetCost).toBe("93.8000");
  });

  it("rechnet Einkaufseinheiten in Verkaufseinheiten um (Gebindeumrechnung)", () => {
    // Palette mit 40 Sack zu 170 €, Fracht 20 € je Palette
    const c = computeCost({ listPrice: "170", unitFactor: "40", freightCostAmount: "20" });
    expect(c.netPurchasePrice).toBe("4.2500");
    expect(c.landedCost).toBe("4.7500");
  });

  it("lehnt Faktor 0 ab", () => {
    expect(() => computeCost({ listPrice: "10", unitFactor: "0" })).toThrow(RangeError);
  });
});

describe("Preisrundung", () => {
  it("rundet auf Cent", () => {
    expect(roundGross("4.235", "CENT")).toBe("4.24");
    expect(roundGross("4.2349", "CENT")).toBe("4.23");
  });
  it("rundet auf Endziffer 9 auf", () => {
    expect(roundGross("4.23", "NINE")).toBe("4.29");
    expect(roundGross("4.29", "NINE")).toBe("4.29");
    expect(roundGross("4.291", "NINE")).toBe("4.39");
    expect(roundGross("4.30", "NINE")).toBe("4.39");
  });
  it("rundet auf Endung ,99 auf", () => {
    expect(roundGross("4.23", "NINETY_NINE")).toBe("4.99");
    expect(roundGross("4.99", "NINETY_NINE")).toBe("4.99");
    expect(roundGross("5.00", "NINETY_NINE")).toBe("5.99");
  });
  it("schlägt einen gerundeten Bruttopreis aus der Zielspanne vor", () => {
    // 4,25 € Einstand, 35 % Spanne → 6,5385 netto → 7,7808 brutto → 7,79
    expect(suggestGross("4.25", "35", "19", "NINE")).toBe("7.79");
  });
  it("berechnet die Preisuntergrenze aus der Mindestspanne (aufgerundet)", () => {
    // 4,25 / 0,9 = 4,7222 netto → 5,6194 brutto → 5,62
    expect(floorGross("4.25", "10", "19")).toBe("5.62");
  });
});

describe("Grundpreis", () => {
  it("berechnet den Grundpreis je Einheit", () => {
    expect(basePrice("7.99", "25")).toBe("0.32");
    expect(basePrice("12.49", "40")).toBe("0.31");
    expect(basePrice("2.99", "0.75")).toBe("3.99");
  });
  it("lehnt Füllmenge 0 ab", () => {
    expect(() => basePrice("1", "0")).toThrow(RangeError);
  });
});

describe("Preisprüfung und Freigabepflicht", () => {
  const base: EvaluateInput = {
    grossPrice: "7.79",
    taxRatePercent: "19",
    landedCost: "4.25",
    previousGrossPrice: "7.49",
    targetMarginPercent: "35",
    minMarginPercent: "10",
    minPriceGross: null,
    approvalThresholdPercent: "10",
    approvalAlways: false,
  };

  it("lässt eine unkritische Änderung ohne Freigabe zu", () => {
    const e = evaluatePrice(base);
    expect(e.requiresApproval).toBe(false);
    expect(e.issues).toEqual([]);
    expect(e.netPrice).toBe("6.5462");
    expect(e.marginPercent).toBe("35.0768");
    expect(e.grossProfit).toBe("2.2962");
  });

  it("erkennt negative Marge und verlangt Freigabe", () => {
    const e = evaluatePrice({ ...base, grossPrice: "4.99", previousGrossPrice: null });
    expect(e.issues.map((i) => i.code)).toContain("NEGATIVE_MARGIN");
    expect(e.issues.find((i) => i.code === "NEGATIVE_MARGIN")?.severity).toBe("error");
    expect(e.requiresApproval).toBe(true);
  });

  it("erkennt fehlenden Einkaufspreis", () => {
    const e = evaluatePrice({ ...base, landedCost: null });
    expect(e.issues.map((i) => i.code)).toEqual(["NO_COST"]);
    expect(e.requiresApproval).toBe(true);
    expect(e.marginPercent).toBeNull();
  });

  it("erkennt Unterschreitung der Preisuntergrenze", () => {
    const e = evaluatePrice({ ...base, grossPrice: "5.49", previousGrossPrice: null });
    expect(e.floorGross).toBe("5.62");
    expect(e.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["BELOW_FLOOR", "BELOW_TARGET"]));
    expect(e.requiresApproval).toBe(true);
  });

  it("nutzt eine manuelle Preisuntergrenze", () => {
    const e = evaluatePrice({ ...base, minPriceGross: "7.99", previousGrossPrice: null });
    expect(e.issues.map((i) => i.code)).toContain("BELOW_FLOOR");
  });

  it("verlangt Freigabe ab der Änderungsschwelle (in beide Richtungen)", () => {
    expect(evaluatePrice({ ...base, grossPrice: "8.24", previousGrossPrice: "7.49" }).requiresApproval).toBe(true); // +10,01 %
    expect(evaluatePrice({ ...base, grossPrice: "8.23", previousGrossPrice: "7.49" }).requiresApproval).toBe(false); // +9,88 %
    const down = evaluatePrice({ ...base, grossPrice: "7.79", previousGrossPrice: "8.99" }); // −13,3 %
    expect(down.issues.map((i) => i.code)).toContain("LARGE_CHANGE");
  });

  it("Zielspanne unterschritten ist nur ein Hinweis", () => {
    const e = evaluatePrice({ ...base, grossPrice: "6.99", previousGrossPrice: "6.99" });
    expect(e.issues.map((i) => i.code)).toEqual(["BELOW_TARGET"]);
    expect(e.requiresApproval).toBe(false);
  });

  it("Einstellung „immer freigeben“", () => {
    expect(evaluatePrice({ ...base, approvalAlways: true }).requiresApproval).toBe(true);
  });
});
