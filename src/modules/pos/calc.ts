import Decimal from "decimal.js";
import { lineGross } from "@/modules/sales/calc";

/**
 * Rechenregeln der Kasse – reine Funktionen ohne Datenbankzugriff.
 *
 * - Positionsbetrag brutto wie im Kundenauftrag (Menge × Preis × (1 − Rabatt %), auf Cent gerundet).
 *   Erstattungen sind negativ.
 * - Netto und Umsatzsteuer je Steuersatz aus der Bruttosumme der Gruppe (wie auf jeder Kassenquittung).
 * - Zahlungen müssen den Bonbetrag genau decken; Rückgeld gibt es nur aus Barzahlung.
 * - Soll-Bestand der Kasse = Wechselgeld + Summe aller Barzahlungen der Schicht (Einlagen positiv,
 *   Entnahmen und Barerstattungen negativ).
 */

type Num = string | number | Decimal;
const d = (v: Num) => (v instanceof Decimal ? v : new Decimal(v));
const c2 = (v: Decimal) => v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);

export type PosLineInput = { kind: "PRODUCT" | "ORDER_PAYMENT" | "RETURN_REFUND"; quantity: Num; unitPrice: Num; discountPercent?: Num; taxRatePercent: Num };

/** Bruttobetrag einer Bonposition (Erstattungen negativ) */
export function posLineGross(l: PosLineInput): string {
  const g = lineGross(d(l.quantity).toString(), d(l.unitPrice).toString(), d(l.discountPercent ?? 0).toString());
  return l.kind === "RETURN_REFUND" ? c2(d(g).neg()) : g;
}

export type TaxGroup = { ratePercent: string; gross: string; net: string; tax: string };

/** Gruppiert Bruttobeträge je Steuersatz und rechnet Netto und Steuer heraus (auch für negative Beträge). */
export function taxGroups(lines: { gross: Num; taxRatePercent: Num }[]): TaxGroup[] {
  const groups = new Map<string, Decimal>();
  for (const l of lines) {
    const rate = d(l.taxRatePercent).toFixed(2);
    groups.set(rate, (groups.get(rate) ?? new Decimal(0)).plus(d(l.gross)));
  }
  return [...groups.entries()]
    .sort(([a], [b]) => Number(b) - Number(a))
    .map(([rate, gross]) => {
      const net = gross.div(new Decimal(1).plus(d(rate).div(100))).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      return { ratePercent: rate, gross: gross.toFixed(2), net: net.toFixed(2), tax: gross.minus(net).toFixed(2) };
    });
}

export function sum(values: Num[]): string {
  return values.reduce<Decimal>((s, v) => s.plus(d(v)), new Decimal(0)).toFixed(2);
}

export type PaymentInput = { method: "CASH" | "CARD"; amount: Num; tendered?: Num | null };
export type CheckedPayment = { method: "CASH" | "CARD"; amount: string; tendered: string | null };
export type PaymentCheck = { ok: true; payments: CheckedPayment[]; change: string } | { ok: false; message: string };

/**
 * Prüft die Zahlungen eines Bons.
 * - Summe der Beträge = Bonbetrag (bei 0 € keine Zahlung nötig, z. B. Umtausch).
 * - Bei positivem Bon nur positive Beträge, bei negativem Bon (Auszahlung) genau eine negative Zahlung.
 * - Höchstens eine Barzahlung; „gegeben“ nur bar und ≥ Betrag. Rückgeld = gegeben − Betrag.
 */
export function checkPayments(total: Num, input: PaymentInput[]): PaymentCheck {
  const t = d(total);
  const payments = input.filter((p) => !d(p.amount).isZero());
  if (t.isZero()) {
    if (payments.length) return { ok: false, message: "Der Bon steht auf 0,00 €. Bitte ohne Zahlung abschließen." };
    return { ok: true, payments: [], change: "0.00" };
  }
  if (!payments.length) return { ok: false, message: "Bitte eine Zahlart wählen." };
  if (payments.filter((p) => p.method === "CASH").length > 1) return { ok: false, message: "Bitte die Barzahlung in einer Zeile erfassen." };
  for (const p of payments) {
    const a = d(p.amount);
    if (a.decimalPlaces() > 2) return { ok: false, message: "Beträge bitte auf Cent angeben." };
    if (t.gt(0) && a.lt(0)) return { ok: false, message: "Bei einem Verkauf sind nur positive Zahlungen möglich." };
    if (t.lt(0) && a.gt(0)) return { ok: false, message: "Bei einer Auszahlung sind nur negative Beträge möglich." };
  }
  if (t.lt(0) && payments.length > 1) return { ok: false, message: "Eine Auszahlung bitte mit einer Zahlart (bar oder auf die Karte) erfassen." };
  const paid = payments.reduce((s, p) => s.plus(d(p.amount)), new Decimal(0));
  if (!paid.eq(t)) {
    return { ok: false, message: `Die Zahlungen (${fmt(paid)}) decken den Bonbetrag (${fmt(t)}) nicht genau.` };
  }
  let change = new Decimal(0);
  const checked: CheckedPayment[] = [];
  for (const p of payments) {
    const amount = d(p.amount);
    let tendered: Decimal | null = p.tendered === null || p.tendered === undefined || p.tendered === "" ? null : d(p.tendered);
    if (tendered && p.method !== "CASH") return { ok: false, message: "Ein gegebener Betrag ist nur bei Barzahlung möglich." };
    if (tendered && amount.lt(0)) tendered = null;
    if (tendered && tendered.lt(amount)) return { ok: false, message: `Gegeben ${fmt(tendered)} ist weniger als der Barbetrag ${fmt(amount)}.` };
    if (tendered) change = tendered.minus(amount);
    checked.push({ method: p.method, amount: amount.toFixed(2), tendered: tendered ? tendered.toFixed(2) : null });
  }
  return { ok: true, payments: checked, change: change.toFixed(2) };
}

const fmt = (v: Decimal) => Number(v.toFixed(2)).toLocaleString("de-DE", { style: "currency", currency: "EUR" });

// ─── Kundenaufträge ───────────────────────────────────────────

export type OrderLineForDue = { quantity: Num; delivered: Num; unitPrice: Num; discountPercent: Num; taxRatePercent: Num };

/**
 * Zu zahlender Betrag je Steuersatz für einen Kundenauftrag.
 * Bestätigte und laufende Aufträge: voller Auftragswert. Abgeschlossen mit Rest bzw. storniert:
 * nur der ausgegebene Teil. Abzüglich bereits an der Kasse gezahlter Beträge je Steuersatz;
 * ein negativer Rest ist eine Rückzahlung (z. B. nach Storno einer Vorkasse).
 */
export function orderOutstanding(status: string, lines: OrderLineForDue[], paid: { taxRatePercent: Num; gross: Num }[]): { groups: { ratePercent: string; due: string; paid: string; open: string }[]; due: string; paid: string; open: string } {
  const deliveredOnly = status === "CLOSED" || status === "CANCELLED";
  const due = new Map<string, Decimal>();
  for (const l of lines) {
    const rate = d(l.taxRatePercent).toFixed(2);
    const qty = deliveredOnly ? d(l.delivered) : d(l.quantity);
    due.set(rate, (due.get(rate) ?? new Decimal(0)).plus(lineGross(qty.toString(), d(l.unitPrice).toString(), d(l.discountPercent).toString())));
  }
  const got = new Map<string, Decimal>();
  for (const p of paid) {
    const rate = d(p.taxRatePercent).toFixed(2);
    got.set(rate, (got.get(rate) ?? new Decimal(0)).plus(d(p.gross)));
  }
  const rates = [...new Set([...due.keys(), ...got.keys()])].sort((a, b) => Number(b) - Number(a));
  const groups = rates.map((r) => {
    const a = due.get(r) ?? new Decimal(0);
    const b = got.get(r) ?? new Decimal(0);
    return { ratePercent: r, due: a.toFixed(2), paid: b.toFixed(2), open: a.minus(b).toFixed(2) };
  });
  return { groups, due: sum(groups.map((g) => g.due)), paid: sum(groups.map((g) => g.paid)), open: sum(groups.map((g) => g.open)) };
}

// ─── TSE-Prozessdaten (DSFinV-K) ─────────────────────────────

/** Reihenfolge der Steuersätze in den Prozessdaten „Kassenbeleg-V1“: 19 %, 7 %, 10,7 %, 5,5 %, 0 % */
const DSFINVK_RATES = ["19.00", "7.00", "10.70", "5.50", "0.00"];

/**
 * Prozessdaten für die TSE nach DSFinV-K („Kassenbeleg-V1“), z. B.
 * `Beleg^75.33_7.99_0.00_0.00_0.00^10.00:Bar_5.00:Unbar`.
 * Vorgangstypen: Beleg (Verkauf), AVTransfer (Einlage/Entnahme), AVBelegabbruch (abgebrochener Bon).
 */
export function processData(type: "Beleg" | "AVTransfer" | "AVSonstiger" | "AVBelegabbruch", groups: { ratePercent: string; gross: string }[], payments: { method: "CASH" | "CARD"; amount: string }[]): string {
  const amounts = DSFINVK_RATES.map((r) => sum(groups.filter((g) => d(g.ratePercent).toFixed(2) === r).map((g) => g.gross)));
  const unknown = groups.filter((g) => !DSFINVK_RATES.includes(d(g.ratePercent).toFixed(2)));
  if (unknown.length) throw new Error(`Steuersatz ${unknown[0].ratePercent} % ist in der DSFinV-K nicht vorgesehen.`);
  const pay = (["CASH", "CARD"] as const)
    .map((m) => ({ m, a: sum(payments.filter((p) => p.method === m).map((p) => p.amount)) }))
    .filter((p) => !d(p.a).isZero())
    .map((p) => `${p.a}:${p.m === "CASH" ? "Bar" : "Unbar"}`)
    .join("_");
  return `${type}^${amounts.join("_")}^${pay}`;
}

/** Steuersatz → Kennung der fiskaly-API */
export function fiskalyVatRate(ratePercent: string): "NORMAL" | "REDUCED_1" | "SPECIAL_RATE_1" | "SPECIAL_RATE_2" | "NULL" {
  const r = d(ratePercent).toFixed(2);
  const map: Record<string, "NORMAL" | "REDUCED_1" | "SPECIAL_RATE_1" | "SPECIAL_RATE_2" | "NULL"> = { "19.00": "NORMAL", "7.00": "REDUCED_1", "10.70": "SPECIAL_RATE_1", "5.50": "SPECIAL_RATE_2", "0.00": "NULL" };
  const v = map[r];
  if (!v) throw new Error(`Steuersatz ${ratePercent} % ist in der TSE nicht vorgesehen.`);
  return v;
}

/** QR-Code-Inhalt nach DSFinV-K Anhang I (V0;Kasse;Prozesstyp;Daten;TA-Nr;Zähler;Start;Ende;Algorithmus;Zeitformat;Signatur;Schlüssel) */
export function tseQrCode(r: { clientSerial: string | null; processType: string | null; processData: string | null; txNumber: number | null; signatureCounter: number | null; startAt: Date | null; endAt: Date | null; algorithm: string | null; signature: string | null; publicKey: string | null }): string | null {
  if (!r.signature || r.txNumber === null || r.signatureCounter === null || !r.startAt || !r.endAt) return null;
  const iso = (v: Date) => v.toISOString().replace(/\.\d{3}Z$/, ".000Z");
  return ["V0", r.clientSerial ?? "", r.processType ?? "", r.processData ?? "", r.txNumber, r.signatureCounter, iso(r.startAt), iso(r.endAt), r.algorithm ?? "", "utcTime", r.signature, r.publicKey ?? ""].join(";");
}

// ─── Tagesabschluss ───────────────────────────────────────────

export type ShiftReceipt = {
  kind: "SALE" | "CASH_IN" | "CASH_OUT" | "CASH_DIFFERENCE" | "OPENING_FLOAT";
  status: "OPEN" | "COMPLETED" | "VOIDED";
  totalGross: Num;
  tseFailed: boolean;
  lines: { kind: "PRODUCT" | "ORDER_PAYMENT" | "RETURN_REFUND"; gross: Num; taxRatePercent: Num }[];
  payments: { method: "CASH" | "CARD"; amount: Num }[];
};

export type ShiftReport = {
  receipts: number;
  voided: number;
  open: number;
  tseFailures: number;
  salesGross: string;
  taxGroups: TaxGroup[];
  byKind: { products: string; orderPayments: string; refunds: string };
  byMethod: { cash: string; card: string };
  cashIn: string;
  cashOut: string;
  openingFloat: string;
  expectedCash: string;
};

/** X-/Z-Bon: Summen einer Schicht aus ihren Belegen (nur abgeschlossene zählen in Umsatz und Kasse). */
export function shiftReport(openingFloat: Num, receipts: ShiftReceipt[]): ShiftReport {
  const done = receipts.filter((r) => r.status === "COMPLETED");
  const sales = done.filter((r) => r.kind === "SALE");
  const lines = sales.flatMap((r) => r.lines);
  const payments = done.flatMap((r) => r.payments.map((p) => ({ ...p, kind: r.kind })));
  const salePayments = payments.filter((p) => p.kind === "SALE");
  // Die Kassendifferenz entsteht erst beim Abschluss und gleicht Soll an Ist an: nicht im Soll.
  // Der Anfangsbestand ist als openingFloat enthalten und zählt nicht doppelt.
  const cashAll = sum(payments.filter((p) => p.method === "CASH" && p.kind !== "CASH_DIFFERENCE" && p.kind !== "OPENING_FLOAT").map((p) => p.amount));
  return {
    receipts: sales.length,
    voided: receipts.filter((r) => r.status === "VOIDED").length,
    open: receipts.filter((r) => r.status === "OPEN").length,
    tseFailures: done.filter((r) => r.tseFailed).length,
    salesGross: sum(sales.map((r) => r.totalGross)),
    taxGroups: taxGroups(lines),
    byKind: {
      products: sum(lines.filter((l) => l.kind === "PRODUCT").map((l) => l.gross)),
      orderPayments: sum(lines.filter((l) => l.kind === "ORDER_PAYMENT").map((l) => l.gross)),
      refunds: sum(lines.filter((l) => l.kind === "RETURN_REFUND").map((l) => l.gross)),
    },
    byMethod: { cash: sum(salePayments.filter((p) => p.method === "CASH").map((p) => p.amount)), card: sum(salePayments.filter((p) => p.method === "CARD").map((p) => p.amount)) },
    cashIn: sum(payments.filter((p) => p.kind === "CASH_IN").map((p) => p.amount)),
    cashOut: sum(payments.filter((p) => p.kind === "CASH_OUT").map((p) => d(p.amount).neg())),
    openingFloat: d(openingFloat).toFixed(2),
    expectedCash: d(openingFloat).plus(cashAll).toFixed(2),
  };
}
