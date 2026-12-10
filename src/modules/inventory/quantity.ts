import Decimal from "decimal.js";

/**
 * Mengenregeln der Bestandsführung. Mengen werden in der Basiseinheit des Artikels mit höchstens
 * drei Nachkommastellen geführt (DECIMAL(14,3)). Es wird nie stillschweigend gerundet: eine Eingabe
 * mit mehr Nachkommastellen als die Einheit erlaubt (z. B. 1,5 Stück) wird abgelehnt.
 */
export const MAX_QUANTITY_DECIMALS = 3;
export const MAX_QUANTITY = new Decimal("99999999999.999");

export type QuantityCheck = { ok: true; value: Decimal } | { ok: false; message: string };

/** Normalisiert Eingaben wie "1,5", " 12 " oder 3 zu einem Dezimalstring. */
export function normalizeQuantityInput(raw: unknown): string | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? String(raw) : null;
  if (typeof raw !== "string") return null;
  const s = raw.trim().replace(/\s/g, "");
  if (!s) return null;
  // deutsches Format: Tausenderpunkte nur zusammen mit Komma ("1.234,5")
  if (s.includes(",")) return s.replace(/\./g, "").replace(",", ".");
  return s;
}

export function checkQuantity(raw: unknown, opts: { unitDecimals?: number; allowZero?: boolean; unitLabel?: string } = {}): QuantityCheck {
  const s = normalizeQuantityInput(raw);
  if (s === null || !/^\d+(\.\d+)?$/.test(s)) return { ok: false, message: "Bitte eine gültige Menge angeben." };
  const value = new Decimal(s);
  if (value.isZero() && !opts.allowZero) return { ok: false, message: "Die Menge muss größer als 0 sein." };
  if (value.gt(MAX_QUANTITY)) return { ok: false, message: "Die Menge ist zu groß." };
  const allowed = Math.min(opts.unitDecimals ?? MAX_QUANTITY_DECIMALS, MAX_QUANTITY_DECIMALS);
  if (value.decimalPlaces() > allowed) {
    return {
      ok: false,
      message:
        allowed === 0
          ? `Die Einheit${opts.unitLabel ? ` „${opts.unitLabel}“` : ""} erlaubt nur ganze Mengen.`
          : `Höchstens ${allowed} Nachkommastellen${opts.unitLabel ? ` für „${opts.unitLabel}“` : ""}.`,
    };
  }
  return { ok: true, value };
}

/** Summe vorzeichenbehafteter Mengen als Dezimalstring */
export function sumQuantities(values: (string | Decimal)[]): Decimal {
  return values.reduce<Decimal>((acc, v) => acc.plus(v), new Decimal(0));
}

/** Inventurdifferenz = gezählt − Buchbestand zum Stichtag */
export function inventoryDifference(counted: string | Decimal, book: string | Decimal): Decimal {
  return new Decimal(counted).minus(book);
}

/** Abweichung Lieferscheinmenge zu erhaltener Menge (einwandfrei + beschädigt) */
export function receiptDeviation(expected: string | null, received: string, damaged: string): { kind: "OVER" | "UNDER" | null; quantity: Decimal } {
  if (expected === null) return { kind: null, quantity: new Decimal(0) };
  const delivered = new Decimal(received).plus(damaged);
  const diff = delivered.minus(expected);
  if (diff.isZero()) return { kind: null, quantity: diff };
  return { kind: diff.gt(0) ? "OVER" : "UNDER", quantity: diff.abs() };
}
