import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";
import { breakdown, bucketOf, findKpi, KPIS, trend, type Fact } from "./catalog";
import { deltaOf, formatKpi } from "@/components/bi/format";

const D = (v: string | number | null) => (v === null ? null : new Decimal(v));
let n = 0;
function fact(p: Partial<Omit<Fact, "m">> & { m: Record<string, string | number | null> }): Fact {
  n++;
  return {
    date: "date" in p ? (p.date ?? null) : new Date("2026-12-01T10:00:00Z"),
    store: "store" in p ? (p.store ?? null) : { id: "s1", label: "M01" },
    category: "category" in p ? (p.category ?? null) : { id: "c1", label: "Werkzeuge" },
    item: "item" in p ? (p.item ?? null) : { id: `i${n}`, label: `Artikel ${n}` },
    record: p.record ?? { id: `r${n}`, label: `Bon ${n}` },
    kind: p.kind ?? "PRODUCT",
    m: Object.fromEntries(Object.entries(p.m).map(([k, v]) => [k, D(v)])),
  };
}
const kpi = (key: string) => findKpi(key)!;
const val = (key: string, facts: Fact[], days = 30) => {
  const k = kpi(key);
  return k.value(facts.filter(k.filter ?? (() => true)), { days })?.toString() ?? null;
};

describe("KPI-Katalog", () => {
  it("hat eindeutige Schlüssel und für jede Kennzahl Formel und Datenherkunft", () => {
    expect(new Set(KPIS.map((k) => k.key)).size).toBe(KPIS.length);
    for (const k of KPIS) {
      expect(k.formula.length).toBeGreaterThan(10);
      expect(k.sources.length).toBeGreaterThan(0);
    }
  });

  it("Umsatz, Bons, Ø Bonwert und Rohertrag aus Kassenpositionen", () => {
    const facts = [
      fact({ record: { id: "b1", label: "1" }, m: { gross: "11.90", net: "10.00", qty: "1", cost: "6" } }),
      fact({ record: { id: "b1", label: "1" }, m: { gross: "23.80", net: "20.00", qty: "2", cost: null } }),
      fact({ record: { id: "b2", label: "2" }, m: { gross: "5.95", net: "5.00", qty: "1", cost: "2" } }),
      fact({ record: { id: "b3", label: "3" }, kind: "RETURN_REFUND", m: { gross: "-5.95", net: "-5.00", qty: "-1", cost: null } }),
    ];
    expect(val("sales-gross", facts)).toBe("41.65");
    expect(val("sales-net", facts)).toBe("35");
    expect(val("receipts", facts)).toBe("2");
    expect(val("basket", facts)).toBe("20.825");
    // Rohertrag nur über Positionen mit Einstand: (10 − 6) + (5 − 2) = 7, Quote 7 / 15
    expect(val("gross-profit", facts)).toBe("7");
    expect(Number(val("gross-margin", facts))).toBeCloseTo(7 / 15, 10);
    expect(Number(val("refund-rate", facts))).toBeCloseTo(5.95 / 41.65, 10);
    expect(kpi("gross-profit").coverage!(facts.filter((f) => f.kind === "PRODUCT"))!.share.toNumber()).toBeCloseTo(15 / 35, 10);
  });

  it("Quoten ohne Basis sind nicht berechenbar statt 0", () => {
    expect(val("basket", [])).toBeNull();
    expect(val("gross-margin", [])).toBeNull();
    expect(val("on-time", [])).toBeNull();
    expect(val("sales-gross", [])).toBe("0");
  });

  it("Mindestbestand: freier Bestand je Artikel über Lagerorte summiert", () => {
    const a = { id: "a", label: "A" };
    const b = { id: "b", label: "B" };
    const facts = [
      fact({ kind: "MIN_CHECK", item: a, date: null, m: { free: "3", min: "5" } }),
      fact({ kind: "MIN_CHECK", item: a, date: null, m: { free: "3", min: "5" } }),
      fact({ kind: "MIN_CHECK", item: b, date: null, m: { free: "0", min: "1" } }),
    ];
    expect(val("below-min", facts)).toBe("1");
  });

  it("Lagerumschlag rechnet den Wareneinsatz auf ein Jahr hoch", () => {
    const facts = [fact({ kind: "SALE", m: { qty: "10", cost: "5" } }), fact({ kind: "STOCK", date: null, m: { qty: "100", cost: "5" } })];
    // 50 € in 73 Tagen → 250 € im Jahr ÷ 500 € Lagerwert = 0,5
    expect(val("turnover", facts, 73)).toBe("0.5");
    expect(val("turnover", [facts[0]], 73)).toBeNull();
  });

  it("Liefertreue zählt pünktliche Lieferungen", () => {
    const facts = [fact({ m: { onTime: 1 } }), fact({ m: { onTime: 0 } }), fact({ m: { onTime: 1 } }), fact({ m: { onTime: 1 } })];
    expect(val("on-time", facts)).toBe("0.75");
  });

  it("Aufschlüsselung summiert sich zur Gesamtsumme, Anteile nur bei additiven Kennzahlen", () => {
    const c2 = { id: "c2", label: "Sanitär" };
    const facts = [fact({ m: { gross: "30" } }), fact({ m: { gross: "10" } }), fact({ category: c2, m: { gross: "60" } }), fact({ category: null, m: { gross: "0" } })];
    const rows = breakdown(kpi("sales-gross"), facts, (f) => f.category, 30);
    expect(rows.map((r) => [r.label, r.value, r.share])).toEqual([
      ["Sanitär", "60", "0.6"],
      ["Werkzeuge", "40", "0.4"],
      ["ohne Zuordnung", "0", "0"],
    ]);
    expect(breakdown(kpi("basket"), facts, (f) => f.category, 30).every((r) => r.share === null)).toBe(true);
  });

  it("Wochen und Monate beginnen in Berliner Ortszeit", () => {
    // Sonntag 23:30 UTC = Montag 00:30 in Berlin
    expect(bucketOf(new Date("2026-12-06T23:30:00Z"), "week")).toBe("2026-12-07");
    expect(bucketOf(new Date("2026-12-06T22:30:00Z"), "week")).toBe("2026-11-30");
    expect(bucketOf(new Date("2026-11-30T23:30:00Z"), "month")).toBe("2026-12-01");
  });

  it("Verlauf ist lückenlos und wählt ab 121 Tagen Monate", () => {
    const facts = [fact({ date: new Date("2026-12-02T10:00:00Z"), m: { gross: "5" } })];
    const w = trend(kpi("sales-gross"), facts, "2026-11-13", "2026-12-12");
    expect(w.by).toBe("week");
    expect(w.points.map((p) => p.bucket)).toEqual(["2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07"]);
    expect(w.points.map((p) => p.value)).toEqual(["0", "0", "0", "5", "0"]);
    expect(trend(kpi("sales-gross"), facts, "2026-01-01", "2026-12-31").points).toHaveLength(12);
  });
});

describe("Anzeige", () => {
  it("formatiert je Einheit", () => {
    expect(formatKpi("1234.5", "EUR").replace(/\s/g, " ")).toBe("1.234,50 €");
    expect(formatKpi("0.3519", "PERCENT")).toBe("35,2 %");
    expect(formatKpi("4.1", "FACTOR")).toBe("4,1 ×");
    expect(formatKpi(null, "COUNT")).toBe("–");
  });

  it("Veränderung in Prozent bzw. Prozentpunkten, Bewertung nach Richtung", () => {
    expect(deltaOf("110", "100", "EUR", "higher")).toEqual({ text: "+10 %", direction: "up", tone: "good" });
    expect(deltaOf("0.05", "0.03", "PERCENT", "lower")).toEqual({ text: "+2,0 Pp.", direction: "up", tone: "bad" });
    expect(deltaOf("5", "0", "COUNT", "higher")).toBeNull();
    expect(deltaOf("5", null, "COUNT", "higher")).toBeNull();
  });
});
