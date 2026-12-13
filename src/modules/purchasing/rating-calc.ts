import Decimal from "decimal.js";

/**
 * Lieferantenbewertung (B-SUP-04): reine Berechnung aus den Belegen eines Lieferanten.
 *
 * Vier Kriterien, jeweils als Quote 0–1:
 * - Termintreue: Bestellungen, deren erster Wareneingang spätestens am bestätigten (sonst gewünschten)
 *   Liefertermin gebucht wurde (gleiche Formel wie die BI-Kennzahl „Liefertreue“).
 * - Mengentreue: Wareneingangspositionen mit Sollmenge, bei denen genau die Sollmenge geliefert wurde;
 *   Falschlieferungen und zurückgewiesene Positionen zählen als Abweichung.
 * - Qualität: Wareneingangspositionen ohne Beschädigung und ohne Zurückweisung; jede Position einer
 *   Mängelretoure (defekt, beschädigt, falscher Artikel, Rückruf) zählt als weitere mangelhafte Position.
 * - Rechnungstreue: abgeschlossene Rechnungen ohne Abweichung von Bestellung und Wareneingang.
 *
 * Die Gesamtpunktzahl ist das gewichtete Mittel der Kriterien mit Daten (×100). Fehlt ein Kriterium,
 * verteilt sich sein Gewicht anteilig auf die übrigen.
 */

export type DeliveryFact = { orderId: string; orderNumber: string; dueDay: string; firstReceiptDay: string };
export type ReceiptLineFact = {
  receiptId: string;
  receiptNumber: string;
  day: string;
  articleNumber: string;
  name: string;
  expected: string | null;
  received: string;
  damaged: string;
  rejected: boolean;
  unexpected: boolean;
};
export type ReturnLineFact = { returnId: string; returnNumber: string; day: string; articleNumber: string; name: string; quantity: string; reason: string };
export type InvoiceFact = { invoiceId: string; number: string; supplierInvoiceNumber: string; day: string; deviationCount: number; deviationAmount: string };

export type RatingFacts = { deliveries: DeliveryFact[]; receiptLines: ReceiptLineFact[]; returnLines: ReturnLineFact[]; invoices: InvoiceFact[] };

export type CriterionKey = "onTime" | "quantity" | "quality" | "invoice";
export const CRITERIA: { key: CriterionKey; label: string; weight: number; basis: string; formula: string }[] = [
  { key: "onTime", label: "Termintreue", weight: 35, basis: "Bestellungen", formula: "Bestellungen mit erstem Wareneingang spätestens am bestätigten (sonst gewünschten) Liefertermin ÷ gelieferte Bestellungen mit Termin" },
  { key: "quantity", label: "Mengentreue", weight: 25, basis: "Positionen", formula: "Wareneingangspositionen mit genau der Sollmenge ÷ Positionen mit Sollmenge (Falschlieferung und Zurückweisung zählen als Abweichung)" },
  { key: "quality", label: "Qualität", weight: 25, basis: "Positionen", formula: "Positionen ohne Beschädigung oder Zurückweisung ÷ alle Wareneingangspositionen; jede Mängelretoure-Position zählt als weitere mangelhafte Position" },
  { key: "invoice", label: "Rechnungstreue", weight: 15, basis: "Rechnungen", formula: "Abgeschlossene Rechnungen ohne Abweichung ÷ abgeschlossene Rechnungen" },
];

/** Mängelgründe einer Lieferantenretoure, die in die Qualität eingehen (Überbestand, Umtausch u. Ä. nicht) */
export const QUALITY_RETURN_REASONS = ["DEFECT", "DAMAGED", "WRONG_ITEM", "RECALL"] as const;

/** Unter dieser Zahl an Belegen (Bestellungen + Rechnungen + Wareneingänge) gilt die Bewertung als vorläufig */
export const MIN_DOCUMENTS = 3;

export type Grade = "A" | "B" | "C";
export const GRADE_LABELS: Record<Grade, string> = { A: "A – zuverlässig", B: "B – mit Auffälligkeiten", C: "C – kritisch" };
export const gradeOf = (score: number): Grade => (score >= 90 ? "A" : score >= 75 ? "B" : "C");

export type Criterion = { key: CriterionKey; label: string; weight: number; good: number; total: number; rate: string | null };
export type IncidentKind = "LATE" | "QUANTITY" | "QUALITY" | "RETURN" | "INVOICE";
export type Incident = { kind: IncidentKind; day: string; document: string; ref: { type: "order" | "receipt" | "return" | "invoice"; id: string }; message: string };

export type Rating = {
  score: string | null;
  grade: Grade | null;
  provisional: boolean;
  documents: number;
  criteria: Criterion[];
  avgDelayDays: string | null;
  invoiceDeviationAmount: string;
  incidents: Incident[];
};

const DAY = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
const fmtDay = (d: string) => d.split("-").reverse().join(".");
const fmtQty = (v: Decimal) => v.toNumber().toLocaleString("de-DE", { maximumFractionDigits: 3 });
const delivered = (l: ReceiptLineFact) => (l.rejected ? new Decimal(0) : new Decimal(l.received).plus(l.damaged));

export function rateSupplier(f: RatingFacts): Rating {
  const incidents: Incident[] = [];

  // Termintreue
  let onTime = 0;
  let delaySum = 0;
  let late = 0;
  for (const d of f.deliveries) {
    const delay = daysBetween(d.dueDay, d.firstReceiptDay);
    if (delay <= 0) {
      onTime++;
      continue;
    }
    late++;
    delaySum += delay;
    incidents.push({ kind: "LATE", day: d.firstReceiptDay, document: d.orderNumber, ref: { type: "order", id: d.orderId }, message: `${delay} ${delay === 1 ? "Tag" : "Tage"} verspätet (Termin ${fmtDay(d.dueDay)}, geliefert ${fmtDay(d.firstReceiptDay)})` });
  }

  // Mengentreue und Qualität aus den Wareneingangspositionen
  let qtyGood = 0;
  let qtyTotal = 0;
  let qualityGood = 0;
  let qualityTotal = 0;
  for (const l of f.receiptLines) {
    const at = { day: l.day, document: l.receiptNumber, ref: { type: "receipt" as const, id: l.receiptId } };
    const label = `${l.articleNumber} ${l.name}`;
    if (l.unexpected || l.expected !== null) {
      qtyTotal++;
      const got = delivered(l);
      if (l.unexpected) incidents.push({ kind: "QUANTITY", ...at, message: `${label}: nicht bestellt bzw. nicht auf dem Lieferschein (Falschlieferung)` });
      else if (l.rejected) incidents.push({ kind: "QUANTITY", ...at, message: `${label}: Lieferung zurückgewiesen (Soll ${fmtQty(new Decimal(l.expected!))})` });
      else if (!got.eq(l.expected!)) {
        const diff = got.minus(l.expected!);
        incidents.push({ kind: "QUANTITY", ...at, message: `${label}: ${fmtQty(got)} statt ${fmtQty(new Decimal(l.expected!))} geliefert (${diff.gt(0) ? "Überlieferung" : "Unterlieferung"} ${fmtQty(diff.abs())})` });
      } else qtyGood++;
    }
    qualityTotal++;
    const damaged = new Decimal(l.damaged);
    if (l.rejected) incidents.push({ kind: "QUALITY", ...at, message: `${label}: zurückgewiesen` });
    else if (damaged.gt(0)) incidents.push({ kind: "QUALITY", ...at, message: `${label}: ${fmtQty(damaged)} beschädigt erhalten` });
    else qualityGood++;
  }
  for (const r of f.returnLines) {
    qualityTotal++;
    incidents.push({ kind: "RETURN", day: r.day, document: r.returnNumber, ref: { type: "return", id: r.returnId }, message: `${r.articleNumber} ${r.name}: ${fmtQty(new Decimal(r.quantity))} zurück (${RETURN_REASON_TEXT[r.reason] ?? r.reason})` });
  }

  // Rechnungstreue
  let invGood = 0;
  let deviationAmount = new Decimal(0);
  for (const i of f.invoices) {
    deviationAmount = deviationAmount.plus(i.deviationAmount);
    if (i.deviationCount === 0) {
      invGood++;
      continue;
    }
    incidents.push({ kind: "INVOICE", day: i.day, document: i.number, ref: { type: "invoice", id: i.invoiceId }, message: `Rechnung ${i.supplierInvoiceNumber}: ${i.deviationCount} ${i.deviationCount === 1 ? "Abweichung" : "Abweichungen"} über ${Number(i.deviationAmount).toLocaleString("de-DE", { style: "currency", currency: "EUR" })}` });
  }

  const counts: Record<CriterionKey, [number, number]> = { onTime: [onTime, f.deliveries.length], quantity: [qtyGood, qtyTotal], quality: [qualityGood, qualityTotal], invoice: [invGood, f.invoices.length] };
  const criteria: Criterion[] = CRITERIA.map((c) => {
    const [good, total] = counts[c.key];
    return { key: c.key, label: c.label, weight: c.weight, good, total, rate: total ? new Decimal(good).div(total).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4) : null };
  });
  const scored = criteria.filter((c) => c.total > 0);
  const weightSum = scored.reduce((s, c) => s + c.weight, 0);
  const score = weightSum
    ? scored.reduce((s, c) => s.plus(new Decimal(c.good).div(c.total).times(c.weight)), new Decimal(0)).div(weightSum).times(100).toDecimalPlaces(1, Decimal.ROUND_HALF_UP)
    : null;
  const documents = f.deliveries.length + f.invoices.length + new Set(f.receiptLines.map((l) => l.receiptId)).size;

  incidents.sort((a, b) => b.day.localeCompare(a.day) || a.document.localeCompare(b.document));
  return {
    score: score?.toFixed(1) ?? null,
    grade: score ? gradeOf(score.toNumber()) : null,
    provisional: documents < MIN_DOCUMENTS,
    documents,
    criteria,
    avgDelayDays: late ? (delaySum / late).toFixed(1) : null,
    invoiceDeviationAmount: deviationAmount.toFixed(2),
    incidents,
  };
}

const RETURN_REASON_TEXT: Record<string, string> = { DEFECT: "defekt", DAMAGED: "beschädigt", WRONG_ITEM: "falscher Artikel", RECALL: "Rückruf" };

/** Teilmenge der Fakten in einem Tageszeitraum [from, to] (Bezugstag: erster Wareneingang, Buchung, Versand, Abschluss) */
export function factsBetween(f: RatingFacts, from: string, to: string): RatingFacts {
  const inside = (d: string) => d >= from && d <= to;
  return {
    deliveries: f.deliveries.filter((d) => inside(d.firstReceiptDay)),
    receiptLines: f.receiptLines.filter((l) => inside(l.day)),
    returnLines: f.returnLines.filter((r) => inside(r.day)),
    invoices: f.invoices.filter((i) => inside(i.day)),
  };
}

/** Monatsverlauf: Punktzahl je Kalendermonat der letzten `months` Monate bis einschließlich `to` */
export function monthlyTrend(f: RatingFacts, to: string, months = 12): { month: string; score: string | null; documents: number }[] {
  const [y, m] = to.split("-").map(Number) as [number, number];
  const out: { month: string; score: string | null; documents: number }[] = [];
  for (let k = months - 1; k >= 0; k--) {
    const d = new Date(Date.UTC(y, m - 1 - k, 1));
    const month = d.toISOString().slice(0, 7);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
    const r = rateSupplier(factsBetween(f, `${month}-01`, last));
    out.push({ month, score: r.score, documents: r.documents });
  }
  return out;
}
