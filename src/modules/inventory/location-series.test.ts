import { describe, expect, it } from "vitest";
import { generateLocationCodes, MAX_SERIES } from "./location-series";

const spec = (o: Partial<Parameters<typeof generateLocationCodes>[0]> = {}) => ({ aisleFrom: "A", aisleTo: "B", rackFrom: 1, rackTo: 2, levelFrom: 1, levelTo: 2, ...o });

describe("Lagerplätze in Serie", () => {
  it("Gang-Regal-Fach mit Buchstaben und zweistelligen Nummern", () => {
    const r = generateLocationCodes(spec());
    expect(r).toEqual({ ok: true, codes: ["A-01-01", "A-01-02", "A-02-01", "A-02-02", "B-01-01", "B-01-02", "B-02-01", "B-02-02"] });
  });
  it("ohne Fach, numerische Gänge, Kleinbuchstaben", () => {
    expect(generateLocationCodes(spec({ levelFrom: null, levelTo: null, aisleFrom: "9", aisleTo: "10", rackFrom: 3, rackTo: 3 }))).toEqual({ ok: true, codes: ["09-03", "10-03"] });
    expect(generateLocationCodes(spec({ aisleFrom: "c", aisleTo: "c", rackTo: 1, levelTo: 1 }))).toEqual({ ok: true, codes: ["C-01-01"] });
  });
  it("prüft Bereiche und Obergrenze", () => {
    expect(generateLocationCodes(spec({ aisleFrom: "C", aisleTo: "A" }))).toMatchObject({ ok: false, field: "aisleTo" });
    expect(generateLocationCodes(spec({ aisleFrom: "A", aisleTo: "3" }))).toMatchObject({ ok: false, field: "aisleTo" });
    expect(generateLocationCodes(spec({ rackFrom: 5, rackTo: 2 }))).toMatchObject({ ok: false, field: "rackTo" });
    expect(generateLocationCodes(spec({ levelTo: null }))).toMatchObject({ ok: false, field: "levelTo" });
    const big = generateLocationCodes(spec({ aisleFrom: "A", aisleTo: "Z", rackFrom: 1, rackTo: 20, levelFrom: 1, levelTo: 5 }));
    expect(big).toMatchObject({ ok: false, message: expect.stringMatching(/2\.600 Lagerplätze; höchstens 2\.000/) });
    expect(MAX_SERIES).toBe(2000);
  });
});
