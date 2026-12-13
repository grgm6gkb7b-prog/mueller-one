import Decimal from "decimal.js";

/**
 * Einkaufskonditionen (B-SUP-03), reine Berechnung.
 *
 * Staffelpreis: Netto-EK je Basiseinheit ab einer Bestellmenge, optional befristet. Ein befristeter Preis
 * ab Menge 0 ist ein Aktions- bzw. Zeitpreis. Gelten an einem Tag für eine Menge mehrere Konditionen, gilt
 * die günstigste. Gilt keine, bleibt es beim Listen-EK abzüglich Sofortrabatt aus dem Artikelstamm.
 *
 * Jahresbonus: Prozentsatz auf das gesamte Bezugsvolumen eines Zeitraums, sobald die Umsatzschwelle
 * erreicht ist. Mehrere Stufen mit demselben Zeitraum bilden eine Bonusstaffel; es gilt die höchste
 * erreichte Stufe.
 */

export type TierCondition = { id: string; minQuantity: string; netPrice: string; validFrom: string | null; validTo: string | null };
export type BonusCondition = { id: string; thresholdAmount: string; percent: string; validFrom: string; validTo: string };

export const activeOn = (c: { validFrom: string | null; validTo: string | null }, day: string) => (!c.validFrom || c.validFrom <= day) && (!c.validTo || c.validTo >= day);

export type PriceResult = {
  /** Netto-EK je Basiseinheit; null, wenn weder Kondition noch Listen-EK vorhanden */
  price: string | null;
  source: "CONDITION" | "LIST" | null;
  conditionId: string | null;
  /** Nächste günstigere Staffel oberhalb der Menge (am selben Tag gültig) */
  nextTier: { minQuantity: string; netPrice: string } | null;
};

const p4 = (v: Decimal.Value) => new Decimal(v).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4);

/** Gültiger Netto-EK für eine Menge (Basiseinheiten) an einem Kalendertag */
export function conditionPrice(input: { listNet: string | null; tiers: TierCondition[]; quantity: string; day: string }): PriceResult {
  const qty = new Decimal(input.quantity);
  const valid = input.tiers.filter((t) => activeOn(t, input.day));
  const applicable = valid.filter((t) => qty.gte(t.minQuantity));
  const best = applicable.reduce<TierCondition | null>((b, t) => (!b || new Decimal(t.netPrice).lt(b.netPrice) ? t : b), null);
  const price = best ? p4(best.netPrice) : input.listNet !== null ? p4(input.listNet) : null;
  const next = price === null
    ? null
    : valid
        .filter((t) => qty.lt(t.minQuantity) && new Decimal(t.netPrice).lt(price))
        .sort((a, b) => new Decimal(a.minQuantity).cmp(b.minQuantity) || new Decimal(a.netPrice).cmp(b.netPrice))[0] ?? null;
  return {
    price,
    source: best ? "CONDITION" : price !== null ? "LIST" : null,
    conditionId: best?.id ?? null,
    nextTier: next ? { minQuantity: new Decimal(next.minQuantity).toFixed(3), netPrice: p4(next.netPrice) } : null,
  };
}

/** Gleiche Staffel (Artikel, Menge, Zeitraum) darf nur einmal aktiv sein */
export function isDuplicateTier(a: Omit<TierCondition, "id" | "netPrice">, b: Omit<TierCondition, "id" | "netPrice">): boolean {
  return new Decimal(a.minQuantity).eq(b.minQuantity) && (a.validFrom ?? null) === (b.validFrom ?? null) && (a.validTo ?? null) === (b.validTo ?? null);
}

export type BonusProgress = {
  validFrom: string;
  validTo: string;
  volume: string;
  tiers: { id: string; thresholdAmount: string; percent: string; reached: boolean }[];
  reached: { thresholdAmount: string; percent: string } | null;
  next: { thresholdAmount: string; percent: string; missing: string } | null;
  /** Bonus auf das bisherige Volumen nach erreichter Stufe */
  expectedBonus: string;
  /** Anteil des Zeitraums, der bis zum Stichtag vergangen ist (0–1) */
  elapsed: string;
};

const DAY = 86_400_000;
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1;

/** Bonusstand je Zeitraum; `volumeOf` liefert das Bezugsvolumen netto für [from, min(to, Stichtag)] */
export function bonusProgress(bonuses: BonusCondition[], volumeOf: (from: string, to: string) => string, today: string): BonusProgress[] {
  const periods = new Map<string, BonusCondition[]>();
  for (const b of bonuses) {
    const k = `${b.validFrom}|${b.validTo}`;
    periods.set(k, [...(periods.get(k) ?? []), b]);
  }
  return [...periods.values()]
    .map((list) => {
      const { validFrom, validTo } = list[0]!;
      const volume = new Decimal(volumeOf(validFrom, validTo < today ? validTo : today));
      const sorted = [...list].sort((a, b) => new Decimal(a.thresholdAmount).cmp(b.thresholdAmount));
      const reached = [...sorted].reverse().find((t) => volume.gte(t.thresholdAmount)) ?? null;
      const next = sorted.find((t) => volume.lt(t.thresholdAmount)) ?? null;
      const elapsed = today < validFrom ? 0 : today >= validTo ? 1 : (days(validFrom, today)) / days(validFrom, validTo);
      return {
        validFrom,
        validTo,
        volume: volume.toFixed(2),
        tiers: sorted.map((t) => ({ id: t.id, thresholdAmount: new Decimal(t.thresholdAmount).toFixed(2), percent: new Decimal(t.percent).toFixed(2), reached: volume.gte(t.thresholdAmount) })),
        reached: reached ? { thresholdAmount: new Decimal(reached.thresholdAmount).toFixed(2), percent: new Decimal(reached.percent).toFixed(2) } : null,
        next: next ? { thresholdAmount: new Decimal(next.thresholdAmount).toFixed(2), percent: new Decimal(next.percent).toFixed(2), missing: new Decimal(next.thresholdAmount).minus(volume).toFixed(2) } : null,
        expectedBonus: reached ? volume.times(reached.percent).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2) : "0.00",
        elapsed: new Decimal(elapsed).toDecimalPlaces(4).toFixed(4),
      };
    })
    .sort((a, b) => b.validFrom.localeCompare(a.validFrom));
}
