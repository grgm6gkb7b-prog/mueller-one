import Decimal from "decimal.js";

/**
 * Preiskalkulation des Handels – reine Funktionen ohne Datenbankzugriff, im Server und im
 * Browser (Kalkulator) identisch nutzbar. Alle Beträge werden als Dezimalzahlen (decimal.js)
 * gerechnet, nie als binäre Gleitkommazahlen. Ein- und Ausgaben sind Strings mit Punkt als
 * Dezimaltrenner (wie sie PostgreSQL für NUMERIC liefert).
 *
 * Begriffe (alle Beträge netto, ohne Umsatzsteuer, je Verkaufseinheit):
 *   Listen-EK            Listenpreis des Lieferanten
 *   Netto-EK             Listen-EK − Sofortrabatt
 *   Einstandspreis       Netto-EK + Bezugskosten
 *   Netto-Netto-Einstand Einstandspreis − nachgelagerte Konditionen (Bonus, Skonto, WKZ)
 *   Rohertrag            Netto-VK − Einstandspreis
 *   Handelsspanne  (%)   Rohertrag / Netto-VK × 100        – bezogen auf den Verkaufspreis
 *   Kalkulationsaufschlag (%) Rohertrag / Einstandspreis × 100 – bezogen auf den Einstandspreis
 *
 * Beispiel: Einstand 10,00 €, Netto-VK 12,50 € → Rohertrag 2,50 €, Spanne 20 %, Aufschlag 25 %.
 */

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
type Dec = InstanceType<typeof D>;
type Num = string | number | Dec;

const HUNDRED = new D(100);
const MONEY_SCALE = 4;

const d = (v: Num) => (v instanceof D ? v : new D(v));
/** Ergebnis als String mit fester Nachkommazahl (für Speicherung in NUMERIC(14,4)). */
const out = (v: Dec, scale = MONEY_SCALE) => v.toDecimalPlaces(scale, D.ROUND_HALF_UP).toFixed(scale);

export function isValidDecimal(v: unknown): v is string {
  return typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v);
}

// ─────────────────────────────────────────────────────────────
// Einkaufsseite
// ─────────────────────────────────────────────────────────────

export type CostInput = {
  /** Listen-EK je Einkaufseinheit */
  listPrice: string;
  /** Verkaufseinheiten je Einkaufseinheit (z. B. 40 Sack je Palette); Standard 1 */
  unitFactor?: string | null;
  discountPercent?: string | null;
  /** Bezugskosten absolut je Einkaufseinheit */
  freightCostAmount?: string | null;
  freightCostPercent?: string | null;
  backendDiscountPercent?: string | null;
};

export type CostBreakdown = {
  listPrice: string;
  discountAmount: string;
  netPurchasePrice: string;
  freightCost: string;
  landedCost: string;
  backendDiscountAmount: string;
  netNetCost: string;
};

/** Rechnet vom Listen-EK je Einkaufseinheit bis zum (Netto-Netto-)Einstandspreis je Verkaufseinheit. */
export function computeCost(input: CostInput): CostBreakdown {
  const factor = d(input.unitFactor || "1");
  if (factor.lte(0)) throw new RangeError("Der Umrechnungsfaktor muss größer als 0 sein.");
  const list = d(input.listPrice).div(factor);
  const discount = list.mul(d(input.discountPercent || "0")).div(HUNDRED);
  const net = list.minus(discount);
  const freight = d(input.freightCostAmount || "0").div(factor).plus(net.mul(d(input.freightCostPercent || "0")).div(HUNDRED));
  const landed = net.plus(freight);
  const backend = net.mul(d(input.backendDiscountPercent || "0")).div(HUNDRED);
  return {
    listPrice: out(list),
    discountAmount: out(discount),
    netPurchasePrice: out(net),
    freightCost: out(freight),
    landedCost: out(landed),
    backendDiscountAmount: out(backend),
    netNetCost: out(landed.minus(backend)),
  };
}

// ─────────────────────────────────────────────────────────────
// Umsatzsteuer
// ─────────────────────────────────────────────────────────────

export function grossToNet(gross: Num, taxRatePercent: Num): string {
  return out(d(gross).div(HUNDRED.plus(d(taxRatePercent)).div(HUNDRED)));
}

export function netToGross(net: Num, taxRatePercent: Num): string {
  return out(d(net).mul(HUNDRED.plus(d(taxRatePercent)).div(HUNDRED)));
}

export function taxAmount(gross: Num, taxRatePercent: Num): string {
  return out(d(gross).minus(d(grossToNet(gross, taxRatePercent))));
}

// ─────────────────────────────────────────────────────────────
// Spanne und Aufschlag
// ─────────────────────────────────────────────────────────────

/** Handelsspanne in % vom Netto-VK. null, wenn der Netto-VK 0 ist. */
export function marginPercent(netPrice: Num, cost: Num): string | null {
  const net = d(netPrice);
  if (net.isZero()) return null;
  return out(net.minus(d(cost)).div(net).mul(HUNDRED));
}

/** Kalkulationsaufschlag in % auf den Einstandspreis. null, wenn der Einstand 0 ist. */
export function markupPercent(netPrice: Num, cost: Num): string | null {
  const c = d(cost);
  if (c.isZero()) return null;
  return out(d(netPrice).minus(c).div(c).mul(HUNDRED));
}

/** Netto-VK aus Einstand und gewünschter Handelsspanne: VK = Einstand / (1 − Spanne). */
export function netFromMargin(cost: Num, margin: Num): string {
  const m = d(margin);
  if (m.gte(HUNDRED)) throw new RangeError("Die Handelsspanne muss kleiner als 100 % sein.");
  return out(d(cost).div(HUNDRED.minus(m).div(HUNDRED)));
}

/** Netto-VK aus Einstand und Kalkulationsaufschlag: VK = Einstand × (1 + Aufschlag). */
export function netFromMarkup(cost: Num, markup: Num): string {
  return out(d(cost).mul(HUNDRED.plus(d(markup)).div(HUNDRED)));
}

/** Aufschlag, der einer Spanne entspricht: a = s / (100 − s) × 100. */
export function marginToMarkup(margin: Num): string {
  const m = d(margin);
  if (m.gte(HUNDRED)) throw new RangeError("Die Handelsspanne muss kleiner als 100 % sein.");
  return out(m.div(HUNDRED.minus(m)).mul(HUNDRED));
}

/** Spanne, die einem Aufschlag entspricht: s = a / (100 + a) × 100. */
export function markupToMargin(markup: Num): string {
  const a = d(markup);
  return out(a.div(HUNDRED.plus(a)).mul(HUNDRED));
}

// ─────────────────────────────────────────────────────────────
// Rundung auf Regalpreise
// ─────────────────────────────────────────────────────────────

export type RoundingRule = "CENT" | "NINE" | "NINETY_NINE";

export const ROUNDING_LABELS: Record<RoundingRule, string> = {
  CENT: "Auf volle Cent",
  NINE: "Endziffer 9 (4,23 → 4,29)",
  NINETY_NINE: "Endung ,99 (4,23 → 4,99)",
};

/** Rundet einen Bruttopreis nach der Preisregel. Gerundet wird bei Schwellenpreisen immer aufwärts. */
export function roundGross(gross: Num, rule: RoundingRule): string {
  const cents = d(gross).mul(HUNDRED);
  let result: Dec;
  switch (rule) {
    case "CENT":
      result = cents.toDecimalPlaces(0, D.ROUND_HALF_UP);
      break;
    case "NINE": {
      const c = cents.toDecimalPlaces(0, D.ROUND_CEIL);
      const rest = c.mod(10);
      result = rest.eq(9) ? c : c.plus(new D(9).minus(rest));
      break;
    }
    case "NINETY_NINE": {
      const c = cents.toDecimalPlaces(0, D.ROUND_CEIL);
      const rest = c.mod(100);
      result = rest.eq(99) ? c : c.plus(new D(99).minus(rest));
      break;
    }
  }
  return result.div(HUNDRED).toFixed(2);
}

/** Preisvorschlag (brutto, gerundet) aus Einstand, Zielspanne und Steuersatz. */
export function suggestGross(cost: Num, targetMargin: Num, taxRatePercent: Num, rule: RoundingRule): string {
  return roundGross(netToGross(netFromMargin(cost, targetMargin), taxRatePercent), rule);
}

/** Preisuntergrenze (brutto, auf Cent aufgerundet) aus Einstand und Mindestspanne. */
export function floorGross(cost: Num, minMargin: Num, taxRatePercent: Num): string {
  const gross = d(netToGross(netFromMargin(cost, minMargin), taxRatePercent));
  return gross.mul(HUNDRED).toDecimalPlaces(0, D.ROUND_CEIL).div(HUNDRED).toFixed(2);
}

// ─────────────────────────────────────────────────────────────
// Grundpreis (Preisangabenverordnung)
// ─────────────────────────────────────────────────────────────

export type BasePriceUnit = "KG" | "L" | "M" | "M2" | "M3";
export const BASE_PRICE_UNIT_LABELS: Record<BasePriceUnit, string> = { KG: "kg", L: "l", M: "m", M2: "m²", M3: "m³" };

/** Grundpreis je 1 kg / 1 l / 1 m / 1 m² / 1 m³ (kaufmännisch auf Cent gerundet). */
export function basePrice(gross: Num, contentQuantity: Num): string {
  const q = d(contentQuantity);
  if (q.lte(0)) throw new RangeError("Die Füllmenge muss größer als 0 sein.");
  return d(gross).div(q).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2);
}

/** Relative Änderung in % (neu gegenüber alt). */
export function changePercent(oldValue: Num, newValue: Num): string | null {
  const o = d(oldValue);
  if (o.isZero()) return null;
  return out(d(newValue).minus(o).div(o).mul(HUNDRED));
}

export function compare(a: Num, b: Num): number {
  return d(a).comparedTo(d(b));
}

export function abs(a: Num): string {
  return d(a).abs().toString();
}

export function subtract(a: Num, b: Num): string {
  return out(d(a).minus(d(b)));
}
