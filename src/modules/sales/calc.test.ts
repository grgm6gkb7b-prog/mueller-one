import { describe, expect, it } from "vitest";
import { allocate, allReserved, consumeReservations, effectiveUnitPrice, fulfillmentStatus, lineGross, openQuantity, orderTotals, salesLineHints, shortfall, toProcure } from "./calc";

describe("Kundenauftrag – Beträge", () => {
  it("rechnet den Positionsbetrag mit Rabatt und rundet kaufmännisch auf Cent", () => {
    expect(lineGross("3", "4.99")).toBe("14.97");
    expect(lineGross("3", "4.99", "10")).toBe("13.47"); // 13,473
    expect(lineGross("2.5", "1.333", "0")).toBe("3.33"); // 3,3325
    expect(lineGross("1", "0.005")).toBe("0.01");
    expect(effectiveUnitPrice("10", "15")).toBe("8.5000");
  });

  it("bildet Netto und Steuer je Steuersatz aus der Bruttosumme", () => {
    const t = orderTotals([
      { quantity: "2", unitPrice: "11.90", discountPercent: "0", taxRatePercent: "19" },
      { quantity: "1", unitPrice: "10.70", discountPercent: "0", taxRatePercent: "7" },
      { quantity: "1", unitPrice: "10.00", discountPercent: "10", taxRatePercent: "19.00" },
    ]);
    expect(t.gross).toBe("43.50");
    expect(t.groups).toEqual([
      { ratePercent: "19.00", gross: "32.80", net: "27.56", tax: "5.24" },
      { ratePercent: "7.00", gross: "10.70", net: "10.00", tax: "0.70" },
    ]);
    expect(t.net).toBe("37.56");
    expect(t.tax).toBe("5.94");
    expect(t.discount).toBe("1.00");
  });

  it("liefert für einen leeren Auftrag Nullsummen", () => {
    expect(orderTotals([])).toEqual({ gross: "0.00", net: "0.00", tax: "0.00", discount: "0.00", groups: [] });
  });
});

describe("Kundenauftrag – Mengen und Status", () => {
  it("berechnet offene Menge, Fehlmenge und Beschaffungsmenge nie negativ", () => {
    expect(openQuantity("10", "4")).toBe("6.000");
    expect(openQuantity("10", "12")).toBe("0.000");
    expect(shortfall("10", "4", "5")).toBe("1.000");
    expect(shortfall("10", "4", "8")).toBe("0.000");
    expect(toProcure("5", "3")).toBe("2.000");
    expect(toProcure("5", "8")).toBe("0.000");
  });

  it("leitet den Auftragsstatus aus ausgegebenen und reservierten Mengen ab", () => {
    expect(fulfillmentStatus([{ quantity: "5", delivered: "0", reserved: "2" }])).toBe("CONFIRMED");
    expect(fulfillmentStatus([{ quantity: "5", delivered: "0", reserved: "5" }, { quantity: "1", delivered: "0", reserved: "1" }])).toBe("READY");
    expect(fulfillmentStatus([{ quantity: "5", delivered: "2", reserved: "3" }])).toBe("PARTIALLY_DELIVERED");
    expect(fulfillmentStatus([{ quantity: "5", delivered: "5", reserved: "0" }])).toBe("COMPLETED");
    expect(fulfillmentStatus([])).toBe("CONFIRMED");
  });

  it("erkennt, ob der offene Rest vollständig reserviert ist", () => {
    expect(allReserved([{ quantity: "5", delivered: "2", reserved: "3" }, { quantity: "1", delivered: "1", reserved: "0" }])).toBe(true);
    expect(allReserved([{ quantity: "5", delivered: "2", reserved: "2" }])).toBe(false);
    expect(allReserved([{ quantity: "5", delivered: "5", reserved: "0" }])).toBe(false);
  });
});

describe("Kundenauftrag – Reservierung und Ausgabe", () => {
  it("verteilt den Bedarf: bevorzugter Platz zuerst, dann größter freier Bestand", () => {
    const balances = [
      { locationId: "a", free: "3" },
      { locationId: "b", free: "10" },
      { locationId: "c", free: "-2" },
      { locationId: "d", free: "0" },
    ];
    expect(allocate("12", balances)).toEqual([{ locationId: "b", quantity: "10.000" }, { locationId: "a", quantity: "2.000" }]);
    expect(allocate("4", balances, "a")).toEqual([{ locationId: "a", quantity: "3.000" }, { locationId: "b", quantity: "1.000" }]);
    expect(allocate("20", balances)).toEqual([{ locationId: "b", quantity: "10.000" }, { locationId: "a", quantity: "3.000" }]);
    expect(allocate("1", [])).toEqual([]);
  });

  it("verbraucht Reservierungen in Reihenfolge und teilt die letzte", () => {
    expect(consumeReservations("7", [{ id: "r1", quantity: "5" }, { id: "r2", quantity: "4" }, { id: "r3", quantity: "1" }])).toEqual([
      { id: "r1", take: "5.000", remainder: "0.000" },
      { id: "r2", take: "2.000", remainder: "2.000" },
    ]);
  });
});

describe("Kundenauftrag – Positionshinweise", () => {
  it("weist auf Preis unter Regalpreis, fehlenden Preis, Auslauf und fehlenden Bestand hin", () => {
    const codes = (o: Partial<Parameters<typeof salesLineHints>[0]>) =>
      salesLineHints({ unitPrice: "10", discountPercent: "0", listPrice: "10", productStatus: "ACTIVE", free: "100", quantity: "1", ...o }).map((h) => h.code);
    expect(codes({})).toEqual([]);
    expect(codes({ discountPercent: "10" })).toEqual(["BELOW_LIST_PRICE"]);
    expect(salesLineHints({ unitPrice: "9", discountPercent: "0", listPrice: "10", productStatus: "ACTIVE", free: "5", quantity: "1" })[0].message).toBe("10 % unter dem Regalpreis 10,00 €.");
    expect(codes({ listPrice: null })).toEqual(["NO_LIST_PRICE"]);
    expect(codes({ productStatus: "PHASE_OUT", free: "0", quantity: "2" })).toEqual(["PHASE_OUT", "NO_STOCK"]);
    expect(codes({ unitPrice: "12" })).toEqual([]);
  });
});
