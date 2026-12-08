import { describe, expect, it } from "vitest";
import { diffSnapshots, normDec } from "./service";

describe("Änderungsvergleich", () => {
  it("normalisiert Dezimalwerte", () => {
    expect(normDec("12.500")).toBe("12.5");
    expect(normDec("40.000000")).toBe("40");
    expect(normDec("007")).toBe("7");
    expect(normDec("")).toBeNull();
    expect(normDec(null)).toBeNull();
  });

  it("liefert nur geänderte Felder mit altem und neuem Wert", () => {
    expect(diffSnapshots({ name: "A", minStock: "5", brand: null }, { name: "A", minStock: "6", brand: "X" })).toEqual({
      minStock: { old: "5", new: "6" },
      brand: { old: null, new: "X" },
    });
  });

  it("erkennt Änderungen in Listen (Lieferanten)", () => {
    const a = { suppliers: [{ supplier: "L1", listPurchasePrice: "1" }] };
    const b = { suppliers: [{ supplier: "L1", listPurchasePrice: "2" }] };
    expect(Object.keys(diffSnapshots(a, b))).toEqual(["suppliers"]);
  });
});
