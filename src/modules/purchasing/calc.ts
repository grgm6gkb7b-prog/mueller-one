import Decimal from "decimal.js";

/**
 * Disposition und Bestellrechnung – reine Funktionen ohne Datenbankzugriff (im Server und in
 * Tests identisch nutzbar). Mengen sind Dezimalstrings in der Basiseinheit des Artikels.
 *
 * Bestellpunktverfahren (docs/15-einkauf-bestellwesen.md):
 *   verfügbar        = freier Bestand + offene Bestellmenge (Zulauf)
 *   Meldebestand     = gepflegter Mindestbestand; sonst Sicherheitsbestand + Tagesbedarf × Lieferzeit
 *   Bestellauslösung = verfügbar ≤ Meldebestand
 *   Zielbestand      = gepflegter Höchstbestand; sonst 2 × Meldebestand
 *   Bedarf           = Zielbestand − verfügbar
 *   Bestellmenge     = Bedarf, mindestens Mindestbestellmenge, aufgerundet auf volle Verpackungseinheiten
 *
 * Es wird nur aufgerundet, nie abgerundet: eine Bestellung deckt den Bedarf immer vollständig.
 */

type Num = string | Decimal;
const d = (v: Num) => (v instanceof Decimal ? v : new Decimal(v));
const q3 = (v: Decimal) => v.toFixed(3);

export type SuggestionInput = {
  /** Freier Bestand (Bestandsart UNRESTRICTED) über alle Lagerplätze */
  free: string;
  /** Offene Bestellmenge freigegebener/übermittelter Bestellungen */
  incoming: string;
  minStock: string | null;
  safetyStock: string | null;
  targetStock: string | null;
  /** Wiederbeschaffungszeit in Tagen */
  leadTimeDays: number | null;
  /** Durchschnittlicher Tagesabsatz (aus Verkaufsbuchungen), "0" wenn unbekannt */
  dailyDemand: string;
  /** Verpackungseinheit in Basiseinheiten (z. B. 40 Sack je Palette); null = keine */
  packSize: string | null;
  /** Mindestbestellmenge in Basiseinheiten; null = keine */
  minOrderQuantity: string | null;
  /** Nachkommastellen der Basiseinheit */
  decimals: number;
};

export type Suggestion = {
  available: string;
  reorderPoint: string | null;
  target: string | null;
  /** Bedarf vor Rundung */
  need: string;
  /** Vorgeschlagene Bestellmenge in Basiseinheiten (0 = keine Bestellung nötig) */
  quantity: string;
  triggered: boolean;
  /** Nachvollziehbare Begründung in Klartext (Reihenfolge = Rechenweg) */
  reasons: string[];
};

const fmt = (v: Num) => Number(d(v).toFixed(3)).toLocaleString("de-DE", { maximumFractionDigits: 3 });

/** Rundet auf die zulässigen Nachkommastellen der Einheit auf (nie ab). */
export function ceilToDecimals(v: Num, decimals: number): Decimal {
  return d(v).toDecimalPlaces(Math.max(0, Math.min(decimals, 3)), Decimal.ROUND_CEIL);
}

/**
 * Bestellmenge aus dem Bedarf: mindestens die Mindestbestellmenge, aufgerundet auf volle
 * Verpackungseinheiten und die Nachkommastellen der Einheit.
 */
export function roundOrderQuantity(need: Num, opts: { packSize: string | null; minOrderQuantity: string | null; decimals: number }): Decimal {
  let q = Decimal.max(d(need), 0);
  if (q.isZero()) return q;
  if (opts.minOrderQuantity && d(opts.minOrderQuantity).gt(q)) q = d(opts.minOrderQuantity);
  if (opts.packSize && d(opts.packSize).gt(0)) {
    const pack = d(opts.packSize);
    q = q.div(pack).toDecimalPlaces(0, Decimal.ROUND_CEIL).mul(pack);
  }
  return ceilToDecimals(q, opts.decimals);
}

export function computeSuggestion(input: SuggestionInput): Suggestion {
  const reasons: string[] = [];
  const free = d(input.free);
  const incoming = d(input.incoming);
  const available = free.plus(incoming);
  reasons.push(`Verfügbar ${fmt(available)} = frei ${fmt(free)} + Zulauf ${fmt(incoming)}.`);

  const daily = d(input.dailyDemand || "0");
  let reorderPoint: Decimal | null = null;
  if (input.minStock !== null) {
    reorderPoint = d(input.minStock);
    reasons.push(`Meldebestand ${fmt(reorderPoint)} (gepflegter Mindestbestand).`);
  } else if (daily.gt(0) && input.leadTimeDays !== null) {
    const safety = d(input.safetyStock ?? "0");
    reorderPoint = ceilToDecimals(safety.plus(daily.mul(input.leadTimeDays)), input.decimals);
    reasons.push(`Meldebestand ${fmt(reorderPoint)} = Sicherheitsbestand ${fmt(safety)} + Tagesbedarf ${fmt(daily)} × ${input.leadTimeDays} Tage Lieferzeit.`);
  } else if (input.safetyStock !== null) {
    reorderPoint = d(input.safetyStock);
    reasons.push(`Meldebestand ${fmt(reorderPoint)} (Sicherheitsbestand; kein Mindestbestand und kein Absatz bekannt).`);
  }
  if (reorderPoint === null) {
    reasons.push("Kein Mindest- oder Sicherheitsbestand gepflegt und kein Absatz bekannt – keine automatische Disposition.");
    return { available: q3(available), reorderPoint: null, target: null, need: "0.000", quantity: "0.000", triggered: false, reasons };
  }

  const triggered = available.lte(reorderPoint) && (reorderPoint.gt(0) || available.lt(0));
  if (!triggered) {
    reasons.push(`Verfügbar liegt über dem Meldebestand – keine Bestellung nötig.`);
    return { available: q3(available), reorderPoint: q3(reorderPoint), target: null, need: "0.000", quantity: "0.000", triggered, reasons };
  }

  let target: Decimal;
  if (input.targetStock !== null && d(input.targetStock).gt(reorderPoint)) {
    target = d(input.targetStock);
    reasons.push(`Auffüllen auf Höchstbestand ${fmt(target)}.`);
  } else {
    target = reorderPoint.mul(2);
    reasons.push(`Kein Höchstbestand über dem Meldebestand gepflegt: Ziel = 2 × Meldebestand = ${fmt(target)}.`);
  }
  const need = Decimal.max(target.minus(available), 0);
  const quantity = roundOrderQuantity(need, input);
  reasons.push(`Bedarf ${fmt(need)} = Ziel ${fmt(target)} − verfügbar ${fmt(available)}.`);
  if (input.minOrderQuantity && d(input.minOrderQuantity).gt(need)) reasons.push(`Angehoben auf die Mindestbestellmenge ${fmt(input.minOrderQuantity)}.`);
  if (input.packSize && d(input.packSize).gt(1) && !quantity.eq(need)) reasons.push(`Aufgerundet auf volle Verpackungseinheiten zu je ${fmt(input.packSize)}.`);
  return { available: q3(available), reorderPoint: q3(reorderPoint), target: q3(target), need: q3(need), quantity: q3(quantity), triggered, reasons };
}

/** Durchschnittlicher Tagesabsatz aus der Absatzmenge eines Zeitraums (auf 3 Stellen gerundet). */
export function dailyDemand(soldQuantity: Num, windowDays: number): string {
  if (windowDays <= 0) return "0.000";
  return d(soldQuantity).abs().div(windowDays).toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toFixed(3);
}

// ─────────────────────────────────────────────────────────────
// Bestellpositionen und Bestellwert
// ─────────────────────────────────────────────────────────────

/**
 * Menge in Basiseinheiten aus Bestellmenge × Faktor. Liefert null, wenn das Ergebnis mehr
 * Nachkommastellen hätte, als die Basiseinheit erlaubt (es wird nie stillschweigend gerundet).
 */
export function baseQuantity(orderQuantity: Num, factor: Num, decimals: number): string | null {
  const q = d(orderQuantity).mul(d(factor));
  if (q.decimalPlaces() > Math.min(decimals, 3)) return null;
  return q3(q);
}

/** Positionswert netto = Menge (Basiseinheit) × Netto-EK je Basiseinheit, kaufmännisch auf Cent gerundet */
export function lineValue(quantity: Num, unitPrice: Num): string {
  return d(quantity).mul(d(unitPrice)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

export function orderValue(lines: { quantity: Num; unitPrice: Num }[]): string {
  return lines.reduce((sum, l) => sum.plus(lineValue(l.quantity, l.unitPrice)), new Decimal(0)).toFixed(2);
}

/** Netto-EK je Basiseinheit aus Listen-EK und Sofortrabatt (Bezugskosten und Bonus sind nicht Teil der Bestellung) */
export function netPurchasePrice(listPrice: Num, discountPercent: Num | null): string {
  const list = d(listPrice);
  return list.minus(list.mul(d(discountPercent ?? "0")).div(100)).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4);
}

/** Offene Menge einer Bestellposition (nie negativ; Überlieferung zählt als erledigt) */
export function openQuantity(quantity: Num, received: Num): string {
  return q3(Decimal.max(d(quantity).minus(d(received)), 0));
}

export type LineHint = { code: "BELOW_MOQ" | "NOT_PACK_MULTIPLE" | "NO_SUPPLIER_LINK" | "PRICE_DEVIATION" | "NEXT_TIER"; message: string };

const eur = (v: Num) => `${d(v).toFixed(2).replace(".", ",")} €`;

/** Hinweise zu einer Bestellposition (keine Fehler: die Einkäuferin entscheidet) */
export function lineHints(input: {
  quantity: string;
  minOrderQuantity: string | null;
  packSize: string | null;
  linked: boolean;
  unitPrice: string;
  /** Gültiger EK nach Konditionen für Menge und Tag (siehe conditions-calc) */
  condition: { price: string | null; source: "CONDITION" | "LIST" | null; nextTier: { minQuantity: string; netPrice: string } | null };
}): LineHint[] {
  const hints: LineHint[] = [];
  if (!input.linked) hints.push({ code: "NO_SUPPLIER_LINK", message: "Artikel ist diesem Lieferanten im Artikelstamm nicht zugeordnet." });
  if (input.minOrderQuantity && d(input.quantity).lt(input.minOrderQuantity)) hints.push({ code: "BELOW_MOQ", message: `Unter der Mindestbestellmenge von ${fmt(input.minOrderQuantity)}.` });
  if (input.packSize && d(input.packSize).gt(0) && !d(input.quantity).mod(input.packSize).isZero()) {
    hints.push({ code: "NOT_PACK_MULTIPLE", message: `Keine volle Verpackungseinheit (je ${fmt(input.packSize)}).` });
  }
  const c = input.condition;
  if (c.price !== null && !d(input.unitPrice).eq(c.price)) {
    hints.push({ code: "PRICE_DEVIATION", message: `Preis weicht vom ${c.source === "CONDITION" ? "gültigen Konditionspreis" : "hinterlegten Netto-EK"} ${eur(c.price)} ab.` });
  }
  if (c.nextTier) hints.push({ code: "NEXT_TIER", message: `Staffel: ab ${fmt(c.nextTier.minQuantity)} gilt ${eur(c.nextTier.netPrice)}.` });
  return hints;
}
