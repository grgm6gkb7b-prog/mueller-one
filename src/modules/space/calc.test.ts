import { describe, expect, it } from "vitest";
import { capacity, facingAdvice, footprint, insideFloor, overlaps, reachDays, revenuePerMeter, shelfUsage, suggestedFacings } from "./calc";

describe("Flächen-Rechnung", () => {
  it("rechnet Kapazität, Reichweite und Facing-Vorschlag", () => {
    expect(capacity(3, 4)).toBe(12);
    expect(reachDays(12, "2")).toBe(6);
    expect(reachDays(12, "0")).toBeNull();
    expect(suggestedFacings("2", 4)).toBe(4); // 14 Stück für 7 Tage, 4 je Facing
    expect(suggestedFacings("0.01", 10)).toBe(1);
    expect(suggestedFacings("1000", 1)).toBe(99);
  });

  it("bewertet Facings nach Reichweite und Status", () => {
    expect(facingAdvice({ productStatus: "ACTIVE", dailySales: "5", capacity: 10, facings: 2 })).toBe("LOW");
    expect(facingAdvice({ productStatus: "ACTIVE", dailySales: "0.1", capacity: 40, facings: 4 })).toBe("HIGH");
    expect(facingAdvice({ productStatus: "ACTIVE", dailySales: "0.1", capacity: 40, facings: 1 })).toBeNull();
    expect(facingAdvice({ productStatus: "ACTIVE", dailySales: "1", capacity: 10, facings: 2 })).toBeNull();
    expect(facingAdvice({ productStatus: "ACTIVE", dailySales: "0", capacity: 10, facings: 2 })).toBe("NO_SALES");
    expect(facingAdvice({ productStatus: "DELISTED", dailySales: "1", capacity: 10, facings: 2 })).toBe("NOT_SALEABLE");
  });

  it("prüft Bodenbelegung, Überschneidung und Grundfläche", () => {
    expect(shelfUsage([{ facings: 2, facingWidthCm: 30 }, { facings: 1, facingWidthCm: 50 }], 100)).toEqual({ usedCm: 110, complete: true, percent: 110, overfull: true });
    expect(shelfUsage([{ facings: 2, facingWidthCm: null }], 100)).toMatchObject({ complete: false, overfull: false });
    const a = { id: "a", x: 0, y: 0, widthCm: 500, depthCm: 60, rotation: 0 };
    const b = { id: "b", x: 500, y: 0, widthCm: 100, depthCm: 60, rotation: 0 }; // berührt nur
    const c = { id: "c", x: 450, y: 30, widthCm: 300, depthCm: 60, rotation: 90 }; // 60 breit, 300 tief
    expect(footprint(c)).toEqual({ x: 450, y: 30, w: 60, h: 300 });
    expect(overlaps([a, b, c])).toEqual([["a", "c"], ["b", "c"]]);
    expect(insideFloor(c, { widthCm: 1000, depthCm: 300 })).toBe(false);
    expect(insideFloor(c, null)).toBe(true);
    expect(revenuePerMeter("1250", 250)).toBe("500.00");
  });
});
