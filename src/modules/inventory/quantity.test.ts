import { describe, expect, it } from "vitest";
import { checkQuantity, inventoryDifference, normalizeQuantityInput, receiptDeviation, sumQuantities } from "./quantity";
import { normalizeLines, requestHash } from "./ledger";

describe("Mengeneingabe", () => {
  it("versteht deutsches und technisches Format", () => {
    expect(normalizeQuantityInput("1,5")).toBe("1.5");
    expect(normalizeQuantityInput(" 12 ")).toBe("12");
    expect(normalizeQuantityInput("1.234,5")).toBe("1234.5");
    expect(normalizeQuantityInput(3)).toBe("3");
    expect(normalizeQuantityInput("")).toBeNull();
    expect(normalizeQuantityInput(Number.NaN)).toBeNull();
  });

  it("rundet nie stillschweigend: Stückartikel nur ganzzahlig", () => {
    const r = checkQuantity("1,5", { unitDecimals: 0, unitLabel: "STK" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain("ganze Mengen");
    expect(checkQuantity("2", { unitDecimals: 0 }).ok).toBe(true);
  });

  it("begrenzt auf drei Nachkommastellen", () => {
    expect(checkQuantity("1.2345").ok).toBe(false);
    expect(checkQuantity("1.234").ok).toBe(true);
    expect(checkQuantity("1,25", { unitDecimals: 2 }).ok).toBe(true);
  });

  it("lehnt 0, negative und unsinnige Werte ab (0 nur wenn erlaubt)", () => {
    expect(checkQuantity("0").ok).toBe(false);
    expect(checkQuantity("0", { allowZero: true }).ok).toBe(true);
    expect(checkQuantity("-1").ok).toBe(false);
    expect(checkQuantity("abc").ok).toBe(false);
    expect(checkQuantity("1e5").ok).toBe(false);
    expect(checkQuantity("999999999999").ok).toBe(false);
  });
});

describe("Rechenregeln", () => {
  it("summiert exakt (keine Gleitkommafehler)", () => {
    expect(sumQuantities(["0.1", "0.2", "-0.3"]).toString()).toBe("0");
  });

  it("Inventurdifferenz = gezählt − Buchbestand", () => {
    expect(inventoryDifference("8", "10").toString()).toBe("-2");
    expect(inventoryDifference("12.5", "10").toString()).toBe("2.5");
  });

  it("Lieferscheinabweichung zählt beschädigte Ware als geliefert", () => {
    expect(receiptDeviation("10", "8", "2")).toMatchObject({ kind: null });
    const under = receiptDeviation("10", "7", "1");
    expect(under.kind).toBe("UNDER");
    expect(under.quantity.toString()).toBe("2");
    expect(receiptDeviation("10", "12", "0").kind).toBe("OVER");
    expect(receiptDeviation(null, "5", "0").kind).toBeNull();
  });
});

describe("Bestandsbuch: Zeilen und Fingerabdruck", () => {
  const P1 = "00000000-0000-4000-8000-000000000002";
  const P2 = "00000000-0000-4000-8000-000000000001";
  const L = "00000000-0000-4000-8000-0000000000aa";

  it("fasst gleiche Schlüssel zusammen, entfernt Nullzeilen und sortiert stabil", () => {
    const lines = normalizeLines([
      { productId: P1, locationId: L, bucket: "UNRESTRICTED", quantity: "5" },
      { productId: P1, locationId: L, bucket: "UNRESTRICTED", quantity: "-5" },
      { productId: P1, locationId: L, bucket: "DAMAGED", quantity: "1" },
      { productId: P2, locationId: L, bucket: "UNRESTRICTED", quantity: "3" },
    ]);
    expect(lines.map((l) => [l.productId, l.bucket, l.quantity.toString()])).toEqual([
      [P2, "UNRESTRICTED", "3"],
      [P1, "DAMAGED", "1"],
    ]);
  });

  it("Fingerabdruck ist unabhängig von der Zeilenreihenfolge, aber abhängig vom Inhalt", () => {
    const a = { productId: P1, locationId: L, bucket: "UNRESTRICTED" as const, quantity: "1" };
    const b = { productId: P2, locationId: L, bucket: "UNRESTRICTED" as const, quantity: "2" };
    const base = { type: "WRITE_OFF" as const, sourceType: "MANUAL" as const, reason: "Bruch" };
    expect(requestHash({ ...base, lines: [a, b] })).toBe(requestHash({ ...base, lines: [b, a] }));
    expect(requestHash({ ...base, lines: [a, b] })).not.toBe(requestHash({ ...base, lines: [a, { ...b, quantity: "3" }] }));
  });
});
