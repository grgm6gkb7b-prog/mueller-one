import { describe, expect, it } from "vitest";
import { matchInvoice, matchLine, type InvoiceLineInput } from "./invoice-calc";

const TOL = { percent: "2", amount: "10" };
const line = (quantity: string, unitPrice: string, order: Partial<NonNullable<InvoiceLineInput["order"]>> | null = {}, taxRatePercent = "19"): InvoiceLineInput => ({
  lineNo: 1,
  articleNumber: "100001",
  quantity,
  unitPrice,
  taxRatePercent,
  order: order === null ? null : { orderedQuantity: "80", orderPrice: "4.25", billableQuantity: "30", invoicedElsewhere: "0", ...order },
});

describe("Rechnungsabgleich je Position", () => {
  it("passt bei Menge und Preis wie geliefert und bestellt", () => {
    expect(matchLine(line("30", "4.25"), TOL)).toMatchObject({ net: "127.50", openToInvoice: "30.000", deviations: [], hints: [] });
  });

  it("Mehrmenge gegenüber gelieferter, noch nicht berechneter Menge", () => {
    const m = matchLine(line("25", "4.25", { invoicedElsewhere: "10" }), TOL);
    expect(m.openToInvoice).toBe("20.000");
    expect(m.deviations).toEqual([expect.objectContaining({ code: "QUANTITY_OVER_DELIVERED", amount: "21.25" })]);
  });

  it("Mindermenge ist eine Teilrechnung, kein Fehler", () => {
    expect(matchLine(line("10", "4.25"), TOL)).toMatchObject({ deviations: [], hints: [expect.objectContaining({ code: "QUANTITY_PARTIAL" })] });
  });

  it("Preistoleranz: Prozent UND Betrag müssen eingehalten sein", () => {
    // +1,2 %, 1,50 € → in Toleranz
    expect(matchLine(line("30", "4.30"), TOL).deviations).toEqual([]);
    // +3,5 % → Abweichung
    expect(matchLine(line("30", "4.40"), TOL).deviations[0]).toMatchObject({ code: "PRICE_ABOVE_ORDER", amount: "4.50" });
    // +1,2 %, aber 1000 Stück → 50 € Mehrbetrag > 10 €
    expect(matchLine(line("1000", "4.30", { billableQuantity: "1000" }), TOL).deviations[0]).toMatchObject({ code: "PRICE_ABOVE_ORDER", amount: "50.00" });
    // günstiger: Hinweis
    expect(matchLine(line("30", "4.00"), TOL)).toMatchObject({ deviations: [], hints: [expect.objectContaining({ code: "PRICE_BELOW_ORDER" })] });
  });

  it("Preis zu einem Bestellpreis von 0 € ist immer eine Abweichung", () => {
    expect(matchLine(line("1", "0.01", { orderPrice: "0" }), TOL).deviations.map((d) => d.code)).toEqual(["PRICE_ABOVE_ORDER"]);
  });

  it("nicht bestellt", () => {
    expect(matchLine(line("2", "5", null), TOL).deviations).toEqual([expect.objectContaining({ code: "NOT_ORDERED", amount: "10.00" })]);
  });
});

describe("Rechnungssumme", () => {
  it("Steuer je Satz auf die Nettosumme, Fracht zum Regelsteuersatz", () => {
    const m = matchInvoice({
      lines: [line("3", "3.33"), { ...line("10", "1.99", {}, "7"), lineNo: 2, articleNumber: "400010" }],
      surchargeNet: "5",
      printedGrossTotal: "38.18",
      tolerance: TOL,
    });
    // 19 %: 9,99 + 5,00 = 14,99 → 2,85; 7 %: 19,90 → 1,39
    expect(m.taxGroups).toEqual([
      { ratePercent: "19.00", net: "14.99", tax: "2.85" },
      { ratePercent: "7.00", net: "19.90", tax: "1.39" },
    ]);
    expect(m).toMatchObject({ net: "34.89", tax: "4.24", gross: "39.13", totalDifference: "-0.95", totalMatches: false });
    expect(m.deviations.map((d) => d.code)).toEqual(["SURCHARGE"]);
  });

  it("Rundungstoleranz 5 Cent", () => {
    const m = (printed: string) => matchInvoice({ lines: [line("30", "4.25")], surchargeNet: "0", printedGrossTotal: printed, tolerance: TOL });
    expect(m("151.78").totalMatches).toBe(true);
    expect(m("151.79").totalMatches).toBe(false);
    expect(matchInvoice({ lines: [line("30", "4.25")], surchargeNet: "0", printedGrossTotal: null, tolerance: TOL }).totalMatches).toBe(false);
  });

  it("summiert den Mehrbetrag aller Abweichungen", () => {
    const m = matchInvoice({ lines: [line("32", "4.40")], surchargeNet: "15", printedGrossTotal: null, tolerance: TOL });
    expect(m.deviationAmount).toBe("28.60");
  });
});
