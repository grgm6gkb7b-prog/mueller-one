import Decimal from "decimal.js";

/**
 * Rechenregeln der Sortimentsanalyse – reine Funktionen ohne Datenbankzugriff.
 *
 *   ABC: Artikel absteigend nach Umsatz sortiert. Liegt der kumulierte Anteil VOR dem Artikel unter der
 *        A-Schwelle (Standard 80 %), ist er A; unter der B-Schwelle (95 %) B; sonst C. Der Artikel, der eine
 *        Schwelle überschreitet, gehört noch zur höheren Klasse. Ohne Umsatz immer C.
 *   XYZ: Variationskoeffizient (Standardabweichung / Mittelwert) der Absatzmengen je Periode zu 30 Tagen.
 *        bis 0,5 X (gleichmäßig), bis 1,0 Y (schwankend), darüber Z (unregelmäßig). Ohne Absatz Z.
 *        Mit weniger als drei Perioden Historie bleibt die XYZ-Klasse offen.
 */

type Num = string | number | Decimal;
const d = (v: Num) => (v instanceof Decimal ? v : new Decimal(v));

export const PERIOD_DAYS = 30;
const PERIOD_MS = PERIOD_DAYS * 86_400_000;
export const MIN_XYZ_PERIODS = 3;

export type AbcClass = "A" | "B" | "C";
export type XyzClass = "X" | "Y" | "Z";
export type AbcResult = { cls: AbcClass; rank: number; sharePercent: string; cumulativePercent: string };

export function classifyAbc(items: { id: string; value: Num }[], aSharePercent: Num, bSharePercent: Num): Map<string, AbcResult> {
  const sorted = [...items].map((i) => ({ id: i.id, value: Decimal.max(d(i.value), 0) })).sort((x, y) => y.value.cmp(x.value) || x.id.localeCompare(y.id));
  const total = sorted.reduce((s, i) => s.plus(i.value), new Decimal(0));
  const a = d(aSharePercent);
  const b = d(bSharePercent);
  const result = new Map<string, AbcResult>();
  let cum = new Decimal(0);
  sorted.forEach((i, idx) => {
    const share = total.isZero() ? new Decimal(0) : i.value.div(total).times(100);
    const before = cum;
    cum = cum.plus(share);
    const cls: AbcClass = i.value.isZero() ? "C" : before.lt(a) ? "A" : before.lt(b) ? "B" : "C";
    result.set(i.id, { cls, rank: idx + 1, sharePercent: share.toFixed(2), cumulativePercent: Decimal.min(cum, 100).toFixed(2) });
  });
  return result;
}

export type XyzResult = { cls: XyzClass | null; cv: string | null; mean: string; reason: "OK" | "NO_DEMAND" | "SHORT_HISTORY" };

export function classifyXyz(series: Num[], xMaxCv: Num, yMaxCv: Num): XyzResult {
  const values = series.map((v) => Decimal.max(d(v), 0));
  if (values.length < MIN_XYZ_PERIODS) return { cls: null, cv: null, mean: "0.000", reason: "SHORT_HISTORY" };
  const n = values.length;
  const mean = values.reduce((s, v) => s.plus(v), new Decimal(0)).div(n);
  if (mean.isZero()) return { cls: "Z", cv: null, mean: "0.000", reason: "NO_DEMAND" };
  const variance = values.reduce((s, v) => s.plus(v.minus(mean).pow(2)), new Decimal(0)).div(n);
  const cv = variance.sqrt().div(mean);
  const cls: XyzClass = cv.lte(d(xMaxCv)) ? "X" : cv.lte(d(yMaxCv)) ? "Y" : "Z";
  return { cls, cv: cv.toFixed(3), mean: mean.toFixed(3), reason: "OK" };
}

/** Index der Periode (0 = jüngste) für einen Buchungszeitpunkt; außerhalb des Zeitraums null */
export function periodIndex(at: Date, to: Date, count: number): number | null {
  const age = to.getTime() - at.getTime();
  if (age < 0) return null;
  const idx = Math.floor(age / PERIOD_MS);
  return idx < count ? idx : null;
}

/** Anzahl voller Perioden seit der ersten Bewegung des Artikels (höchstens count, mindestens 1) */
export function usablePeriods(firstActivity: Date | null, to: Date, count: number): number {
  if (!firstActivity) return count;
  const full = Math.floor((to.getTime() - firstActivity.getTime()) / PERIOD_MS);
  return Math.max(1, Math.min(count, full));
}

/** Beginn des Betrachtungszeitraums */
export function periodStart(to: Date, count: number): Date {
  return new Date(to.getTime() - count * PERIOD_MS);
}

/** Reichweite in Tagen bei gleichbleibendem Absatz; ohne Absatz null (unbegrenzt) */
export function coverageDays(stock: Num, soldInPeriod: Num, periodDays: number): number | null {
  const sold = d(soldInPeriod);
  if (sold.lte(0) || periodDays <= 0) return null;
  return d(stock).div(sold.div(periodDays)).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
}

/** Ganze Tage seit dem letzten Verkauf; ohne Verkauf null */
export function daysSince(at: Date | null, now: Date): number | null {
  return at ? Math.floor((now.getTime() - at.getTime()) / 86_400_000) : null;
}

/** Langsamdreher: Bestand vorhanden und seit mindestens `days` Tagen (oder nie) verkauft */
export function isSlowMover(stock: Num, lastSaleAt: Date | null, now: Date, days: number): boolean {
  if (d(stock).lte(0)) return false;
  const since = daysSince(lastSaleAt, now);
  return since === null || since >= days;
}

/** Handlungsempfehlung je Matrixfeld (Baumarkt-üblich, als Hinweis, nicht als Automatik) */
export const CELL_ADVICE: Record<`${AbcClass}${XyzClass}`, string> = {
  AX: "Wichtig und gut planbar: knapp disponieren, Bestellpunkt eng führen, nie ausverkaufen.",
  AY: "Wichtig, schwankend: Sicherheitsbestand prüfen, Saison und Aktionen einplanen.",
  AZ: "Wichtig, unregelmäßig: Bedarf mit dem Verkauf abstimmen, ggf. auf Kundenbestellung umstellen.",
  BX: "Mittlerer Umsatz, planbar: automatischer Bestellvorschlag genügt.",
  BY: "Mittlerer Umsatz, schwankend: Mindestbestand regelmäßig überprüfen.",
  BZ: "Mittlerer Umsatz, unregelmäßig: Bestand niedrig halten, Lieferzeit kurz verhandeln.",
  CX: "Geringer Umsatz, planbar: größere Bestellmengen, wenig Pflegeaufwand.",
  CY: "Geringer Umsatz, schwankend: Listung und Platz im Regal hinterfragen.",
  CZ: "Geringer Umsatz, unregelmäßig: Auslistung oder Bestellartikel prüfen.",
};
