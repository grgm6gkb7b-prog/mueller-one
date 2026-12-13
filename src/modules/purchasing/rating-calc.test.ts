import { describe, expect, it } from "vitest";
import { factsBetween, gradeOf, monthlyTrend, rateSupplier, type RatingFacts, type ReceiptLineFact } from "./rating-calc";

const line = (o: Partial<ReceiptLineFact> = {}): ReceiptLineFact => ({
  receiptId: "r1", receiptNumber: "WE-1", day: "2026-11-10", articleNumber: "100001", name: "Bohrer", expected: "10", received: "10", damaged: "0", rejected: false, unexpected: false, ...o,
});
const facts = (o: Partial<RatingFacts> = {}): RatingFacts => ({ deliveries: [], receiptLines: [], returnLines: [], invoices: [], ...o });

describe("Lieferantenbewertung", () => {
  it("ohne Belege gibt es keine Punktzahl", () => {
    const r = rateSupplier(facts());
    expect(r.score).toBeNull();
    expect(r.grade).toBeNull();
    expect(r.provisional).toBe(true);
    expect(r.criteria.every((c) => c.rate === null)).toBe(true);
  });

  it("Termintreue: am Termin oder früher ist pünktlich, danach mit Verzug in Tagen", () => {
    const r = rateSupplier(facts({
      deliveries: [
        { orderId: "o1", orderNumber: "BE-1", dueDay: "2026-11-10", firstReceiptDay: "2026-11-10" },
        { orderId: "o2", orderNumber: "BE-2", dueDay: "2026-11-10", firstReceiptDay: "2026-11-08" },
        { orderId: "o3", orderNumber: "BE-3", dueDay: "2026-11-10", firstReceiptDay: "2026-11-13" },
        { orderId: "o4", orderNumber: "BE-4", dueDay: "2026-11-10", firstReceiptDay: "2026-11-11" },
      ],
    }));
    const c = r.criteria.find((x) => x.key === "onTime")!;
    expect([c.good, c.total, c.rate]).toEqual([2, 4, "0.5000"]);
    expect(r.avgDelayDays).toBe("2.0");
    expect(r.incidents.filter((i) => i.kind === "LATE").map((i) => i.message)).toEqual([
      "3 Tage verspätet (Termin 10.11.2026, geliefert 13.11.2026)",
      "1 Tag verspätet (Termin 10.11.2026, geliefert 11.11.2026)",
    ]);
    // nur Termintreue hat Daten → Punktzahl = Quote
    expect(r.score).toBe("50.0");
  });

  it("Mengentreue: genaue Sollmenge, Unter-/Überlieferung, Falschlieferung, Zurückweisung; Positionen ohne Sollmenge zählen nicht", () => {
    const r = rateSupplier(facts({
      receiptLines: [
        line(),
        line({ received: "8" }),
        line({ received: "11", articleNumber: "100002" }),
        line({ received: "9", damaged: "1" }),
        line({ expected: null, unexpected: true, received: "2" }),
        line({ rejected: true }),
        line({ expected: null }),
      ],
    }));
    const c = r.criteria.find((x) => x.key === "quantity")!;
    expect([c.good, c.total]).toEqual([2, 6]);
    const msgs = r.incidents.filter((i) => i.kind === "QUANTITY").map((i) => i.message);
    expect(msgs).toContain("100001 Bohrer: 8 statt 10 geliefert (Unterlieferung 2)");
    expect(msgs).toContain("100002 Bohrer: 11 statt 10 geliefert (Überlieferung 1)");
    expect(msgs.some((m) => m.includes("Falschlieferung"))).toBe(true);
    expect(msgs.some((m) => m.includes("zurückgewiesen"))).toBe(true);
  });

  it("Qualität: Beschädigung, Zurückweisung und Mängelretouren zählen als mangelhaft", () => {
    const r = rateSupplier(facts({
      receiptLines: [line(), line({ received: "9", damaged: "1" }), line({ rejected: true }), line()],
      returnLines: [{ returnId: "x", returnNumber: "LR-1", day: "2026-11-12", articleNumber: "100001", name: "Bohrer", quantity: "1", reason: "DEFECT" }],
    }));
    const c = r.criteria.find((x) => x.key === "quality")!;
    expect([c.good, c.total, c.rate]).toEqual([2, 5, "0.4000"]);
    expect(r.incidents.find((i) => i.kind === "RETURN")!.message).toBe("100001 Bohrer: 1 zurück (defekt)");
  });

  it("Rechnungstreue und gewichtete Gesamtpunktzahl mit Note", () => {
    const r = rateSupplier(facts({
      deliveries: [{ orderId: "o1", orderNumber: "BE-1", dueDay: "2026-11-10", firstReceiptDay: "2026-11-10" }],
      receiptLines: [line(), line({ received: "8" })],
      invoices: [
        { invoiceId: "i1", number: "RE-1", supplierInvoiceNumber: "A-1", day: "2026-11-12", deviationCount: 0, deviationAmount: "0" },
        { invoiceId: "i2", number: "RE-2", supplierInvoiceNumber: "A-2", day: "2026-11-13", deviationCount: 2, deviationAmount: "14.00" },
      ],
    }));
    // Termin 1,0×35 + Menge 0,5×25 + Qualität 1,0×25 + Rechnung 0,5×15 = 80 von 100
    expect(r.score).toBe("80.0");
    expect(r.grade).toBe("B");
    expect(r.invoiceDeviationAmount).toBe("14.00");
    expect(r.documents).toBe(4);
    expect(r.provisional).toBe(false);
    expect(r.incidents.find((i) => i.kind === "INVOICE")!.message).toMatch(/^Rechnung A-2: 2 Abweichungen über 14,00\s€$/);
  });

  it("fehlende Kriterien verteilen ihr Gewicht anteilig", () => {
    const r = rateSupplier(facts({ receiptLines: [line(), line(), line({ received: "9", damaged: "1" }), line()] }));
    // Menge 4/4 (Beschädigtes zählt als geliefert), Qualität 3/4; je Gewicht 25 → 87,5
    expect(r.score).toBe("87.5");
    expect(r.criteria.find((c) => c.key === "onTime")!.rate).toBeNull();
  });

  it("Notengrenzen", () => {
    expect([gradeOf(100), gradeOf(90), gradeOf(89.9), gradeOf(75), gradeOf(74.9), gradeOf(0)]).toEqual(["A", "A", "B", "B", "C", "C"]);
  });

  it("Zeitraum und Monatsverlauf", () => {
    const f = facts({
      deliveries: [
        { orderId: "o1", orderNumber: "BE-1", dueDay: "2026-09-10", firstReceiptDay: "2026-09-12" },
        { orderId: "o2", orderNumber: "BE-2", dueDay: "2026-11-10", firstReceiptDay: "2026-11-10" },
      ],
    });
    expect(factsBetween(f, "2026-10-01", "2026-12-31").deliveries).toHaveLength(1);
    const t = monthlyTrend(f, "2026-12-13", 12);
    expect(t).toHaveLength(12);
    expect(t[0]!.month).toBe("2026-01");
    expect(t.at(-1)!.month).toBe("2026-12");
    expect(t.find((m) => m.month === "2026-09")!.score).toBe("0.0");
    expect(t.find((m) => m.month === "2026-11")!.score).toBe("100.0");
    expect(t.find((m) => m.month === "2026-10")!.score).toBeNull();
  });
});
