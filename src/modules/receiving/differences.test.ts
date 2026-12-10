import { describe, expect, it } from "vitest";
import { computeDifferences, type ReceiptItemView } from "./service";

const item = (over: Partial<ReceiptItemView>): ReceiptItemView => ({
  id: "i",
  productId: "p",
  articleNumber: "100001",
  name: "Bohrschrauber",
  unit: "STK",
  decimals: 0,
  gtin: null,
  locationId: "l",
  locationCode: "A-01",
  expectedQuantity: null,
  receivedQuantity: "0.000",
  damagedQuantity: "0.000",
  isUnexpected: false,
  rejected: false,
  scanCount: 0,
  note: null,
  onOrder: false,
  deviation: { kind: null, quantity: "0.000" },
  ...over,
});

describe("Differenzprotokoll Wareneingang", () => {
  it("meldet Unterlieferung und Beschädigung", () => {
    const d = computeDifferences([item({ expectedQuantity: "10.000", receivedQuantity: "7.000", damagedQuantity: "1.000", deviation: { kind: "UNDER", quantity: "2.000" } })]);
    expect(d.map((x) => x.kind)).toEqual(["UNDER", "DAMAGED"]);
    expect(d[0].message).toContain("2 STK weniger");
  });

  it("meldet Überlieferung und Falschlieferung", () => {
    const d = computeDifferences([item({ isUnexpected: true, expectedQuantity: "1.000", receivedQuantity: "3.000", deviation: { kind: "OVER", quantity: "2.000" } })]);
    expect(d.map((x) => x.kind)).toEqual(["UNEXPECTED", "OVER"]);
  });

  it("zurückgewiesene Ware erscheint nur als Zurückweisung", () => {
    const d = computeDifferences([item({ rejected: true, receivedQuantity: "5.000", damagedQuantity: "1.000", isUnexpected: true, note: "Falscher Artikel" })]);
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ kind: "REJECTED", quantity: "6.000" });
    expect(d[0].message).toContain("Falscher Artikel");
  });

  it("vergleicht mit Bestellbezug gegen die offene Bestellmenge", () => {
    const d = computeDifferences(
      [
        item({ onOrder: true, expectedQuantity: "40.000", receivedQuantity: "30.000", deviation: { kind: "UNDER", quantity: "10.000" } }),
        item({ productId: "x", isUnexpected: true, receivedQuantity: "2.000" }),
      ],
      "ORDER",
    );
    expect(d.map((x) => x.kind)).toEqual(["UNDER", "UNEXPECTED"]);
    expect(d[0].message).toBe("10 STK weniger geliefert als bestellt (40). Rest bleibt in der Bestellung offen.");
    expect(d[1].message).toBe("Artikel steht nicht auf der Bestellung.");
  });

  it("keine Abweichung bei passender Lieferung", () => {
    expect(computeDifferences([item({ expectedQuantity: "4.000", receivedQuantity: "4.000" })])).toEqual([]);
  });
});
