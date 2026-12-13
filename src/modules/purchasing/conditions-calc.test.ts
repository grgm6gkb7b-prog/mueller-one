import { describe, expect, it } from "vitest";
import { activeOn, bonusProgress, conditionPrice, isDuplicateTier, type TierCondition } from "./conditions-calc";

const tier = (id: string, minQuantity: string, netPrice: string, validFrom: string | null = null, validTo: string | null = null): TierCondition => ({ id, minQuantity, netPrice, validFrom, validTo });

describe("Einkaufskonditionen", () => {
  it("Gültigkeit einschließlich Start- und Endtag, offen ohne Datum", () => {
    expect(activeOn({ validFrom: "2026-12-01", validTo: "2026-12-31" }, "2026-12-01")).toBe(true);
    expect(activeOn({ validFrom: "2026-12-01", validTo: "2026-12-31" }, "2026-12-31")).toBe(true);
    expect(activeOn({ validFrom: "2026-12-01", validTo: "2026-12-31" }, "2027-01-01")).toBe(false);
    expect(activeOn({ validFrom: null, validTo: null }, "1999-01-01")).toBe(true);
  });

  it("ohne Kondition gilt der Listen-EK, ohne beides kein Preis", () => {
    expect(conditionPrice({ listNet: "4.25", tiers: [], quantity: "10", day: "2026-12-13" })).toEqual({ price: "4.2500", source: "LIST", conditionId: null, nextTier: null });
    expect(conditionPrice({ listNet: null, tiers: [], quantity: "10", day: "2026-12-13" }).price).toBeNull();
  });

  it("Staffel: ab der Menge gilt der Staffelpreis, darunter Hinweis auf die nächste Stufe", () => {
    const tiers = [tier("t0", "0", "4.20"), tier("t1", "40", "4.00"), tier("t2", "200", "3.80")];
    expect(conditionPrice({ listNet: "4.25", tiers, quantity: "39", day: "2026-12-13" })).toEqual({ price: "4.2000", source: "CONDITION", conditionId: "t0", nextTier: { minQuantity: "40.000", netPrice: "4.0000" } });
    expect(conditionPrice({ listNet: "4.25", tiers, quantity: "40", day: "2026-12-13" })).toMatchObject({ price: "4.0000", conditionId: "t1", nextTier: { minQuantity: "200.000" } });
    expect(conditionPrice({ listNet: "4.25", tiers, quantity: "500", day: "2026-12-13" })).toMatchObject({ price: "3.8000", nextTier: null });
  });

  it("befristeter Aktionspreis gilt nur im Zeitraum; es gilt immer die günstigste anwendbare Kondition", () => {
    const tiers = [tier("base", "40", "4.00"), tier("promo", "0", "3.90", "2026-12-01", "2026-12-31")];
    expect(conditionPrice({ listNet: "4.25", tiers, quantity: "80", day: "2026-12-13" })).toMatchObject({ price: "3.9000", conditionId: "promo", nextTier: null });
    expect(conditionPrice({ listNet: "4.25", tiers, quantity: "80", day: "2027-01-02" })).toMatchObject({ price: "4.0000", conditionId: "base" });
    expect(conditionPrice({ listNet: "4.25", tiers, quantity: "10", day: "2027-01-02" })).toMatchObject({ price: "4.2500", source: "LIST", nextTier: { minQuantity: "40.000", netPrice: "4.0000" } });
  });

  it("eine Kondition über dem Listen-EK (Preiserhöhung) gilt trotzdem", () => {
    expect(conditionPrice({ listNet: "4.25", tiers: [tier("up", "0", "4.60", "2027-01-01")], quantity: "1", day: "2027-01-05" }).price).toBe("4.6000");
  });

  it("Doppelte Staffel erkennt gleiche Menge und gleichen Zeitraum", () => {
    expect(isDuplicateTier({ minQuantity: "40", validFrom: null, validTo: null }, { minQuantity: "40.000", validFrom: null, validTo: null })).toBe(true);
    expect(isDuplicateTier({ minQuantity: "40", validFrom: "2026-12-01", validTo: null }, { minQuantity: "40", validFrom: null, validTo: null })).toBe(false);
  });

  it("Bonusstaffel: höchste erreichte Stufe auf das gesamte Volumen, Abstand zur nächsten", () => {
    const bonuses = [
      { id: "b1", thresholdAmount: "10000", percent: "1", validFrom: "2026-01-01", validTo: "2026-12-31" },
      { id: "b2", thresholdAmount: "25000", percent: "2", validFrom: "2026-01-01", validTo: "2026-12-31" },
    ];
    const calls: string[] = [];
    const [p] = bonusProgress(bonuses, (from, to) => (calls.push(`${from}..${to}`), "12500"), "2026-07-02");
    expect(calls).toEqual(["2026-01-01..2026-07-02"]);
    expect(p).toMatchObject({ volume: "12500.00", reached: { percent: "1.00" }, next: { thresholdAmount: "25000.00", missing: "12500.00" }, expectedBonus: "125.00" });
    expect(Number(p!.elapsed)).toBeCloseTo(183 / 365, 3);
    expect(p!.tiers.map((t) => t.reached)).toEqual([true, false]);

    const [none] = bonusProgress(bonuses, () => "900", "2026-03-01");
    expect(none).toMatchObject({ reached: null, expectedBonus: "0.00", next: { missing: "9100.00" } });
    const [after] = bonusProgress(bonuses, (_f, to) => (to === "2026-12-31" ? "30000" : "0"), "2027-02-01");
    expect(after).toMatchObject({ elapsed: "1.0000", expectedBonus: "600.00", next: null });
  });
});
