import { describe, expect, it } from "vitest";
import { classifyAbc, classifyXyz, coverageDays, daysSince, isSlowMover, periodIndex, usablePeriods } from "./calc";

const day = 86_400_000;

describe("ABC-Analyse", () => {
  it("ordnet nach kumuliertem Umsatzanteil, die Grenzüberschreitung zählt zur höheren Klasse", () => {
    const r = classifyAbc(
      [
        { id: "a", value: "700" },
        { id: "b", value: "150" },
        { id: "c", value: "100" },
        { id: "d", value: "40" },
        { id: "e", value: "10" },
        { id: "f", value: "0" },
      ],
      80,
      95,
    );
    expect(["a", "b", "c", "d", "e", "f"].map((id) => r.get(id)!.cls)).toEqual(["A", "A", "B", "C", "C", "C"]);
    expect(r.get("a")).toMatchObject({ rank: 1, sharePercent: "70.00", cumulativePercent: "70.00" });
    expect(r.get("c")!.cumulativePercent).toBe("95.00");
  });

  it("stuft ohne Umsatz alles als C ein", () => {
    const r = classifyAbc([{ id: "a", value: 0 }, { id: "b", value: "0" }], 80, 95);
    expect([...r.values()].map((x) => x.cls)).toEqual(["C", "C"]);
  });
});

describe("XYZ-Analyse", () => {
  it("klassifiziert nach Variationskoeffizient", () => {
    expect(classifyXyz([10, 10, 10, 10], 0.5, 1)).toMatchObject({ cls: "X", cv: "0.000" });
    expect(classifyXyz([5, 15, 5, 15], 0.5, 1)).toMatchObject({ cls: "X", cv: "0.500" });
    expect(classifyXyz([0, 20, 0, 20, 10], 0.5, 1)).toMatchObject({ cls: "Y" });
    expect(classifyXyz([0, 0, 0, 40], 0.5, 1)).toMatchObject({ cls: "Z", cv: "1.732" });
  });

  it("lässt die Klasse bei zu kurzer Historie offen und setzt ohne Absatz Z", () => {
    expect(classifyXyz([3, 4], 0.5, 1)).toMatchObject({ cls: null, reason: "SHORT_HISTORY" });
    expect(classifyXyz([0, 0, 0], 0.5, 1)).toMatchObject({ cls: "Z", reason: "NO_DEMAND" });
  });
});

describe("Perioden, Reichweite und Langsamdreher", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  it("ordnet Buchungen Perioden zu 30 Tagen zu", () => {
    expect(periodIndex(new Date(now.getTime() - 5 * day), now, 12)).toBe(0);
    expect(periodIndex(new Date(now.getTime() - 31 * day), now, 12)).toBe(1);
    expect(periodIndex(new Date(now.getTime() - 400 * day), now, 12)).toBeNull();
    expect(usablePeriods(new Date(now.getTime() - 95 * day), now, 12)).toBe(3);
    expect(usablePeriods(new Date(now.getTime() - 2 * day), now, 12)).toBe(1);
    expect(usablePeriods(null, now, 12)).toBe(12);
  });

  it("rechnet Reichweite und erkennt Langsamdreher", () => {
    expect(coverageDays("30", "90", 90)).toBe(30);
    expect(coverageDays("30", "0", 90)).toBeNull();
    expect(daysSince(new Date(now.getTime() - 100 * day), now)).toBe(100);
    expect(isSlowMover("5", null, now, 90)).toBe(true);
    expect(isSlowMover("5", new Date(now.getTime() - 100 * day), now, 90)).toBe(true);
    expect(isSlowMover("5", new Date(now.getTime() - 10 * day), now, 90)).toBe(false);
    expect(isSlowMover("0", null, now, 90)).toBe(false);
  });
});
