import Decimal from "decimal.js";

/**
 * Reine Rechenfunktionen für Retouren (ohne Datenbank, unit-getestet).
 */

type Num = Decimal.Value;
const d = (v: Num) => new Decimal(v);

/** Noch zurücknehmbare Menge: ausgegeben bzw. geliefert abzüglich bereits zurückgegeben (nie negativ) */
export function returnable(delivered: Num, alreadyReturned: Num): string {
  return Decimal.max(d(delivered).minus(alreadyReturned), 0).toFixed(3);
}

/** Positionswert (Menge × Preis), auf Cent gerundet */
export function lineValue(quantity: Num, unitPrice: Num): string {
  return d(quantity).mul(unitPrice).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

/** Summe der Positionswerte */
export function returnTotal(lines: { quantity: Num; unitPrice: Num }[]): string {
  return lines.reduce((s, l) => s.plus(lineValue(l.quantity, l.unitPrice)), new Decimal(0)).toFixed(2);
}

/** Abweichung der Gutschrift vom erwarteten Wert (positiv = mehr gutgeschrieben) */
export function creditDifference(expected: Num, credited: Num): string {
  return d(credited).minus(expected).toFixed(2);
}

/**
 * Bereits zurückgegebene Mengen je Bezugsposition aus Retourenpositionen. Gezählt werden
 * Positionen der Retouren in `countStatuses` (z. B. gebucht und Entwurf, damit zwei offene Entwürfe
 * nicht mehr zurückgeben als geliefert); `excludeItemId` lässt die gerade geänderte Position aus.
 */
export function returnedByRef<T extends { id: string; refId: string | null; quantity: Num; status: string }>(
  items: T[],
  opts: { countStatuses: readonly string[]; excludeItemId?: string },
): Map<string, Decimal> {
  const map = new Map<string, Decimal>();
  for (const i of items) {
    if (!i.refId || i.id === opts.excludeItemId || !opts.countStatuses.includes(i.status)) continue;
    map.set(i.refId, (map.get(i.refId) ?? new Decimal(0)).plus(i.quantity));
  }
  return map;
}
