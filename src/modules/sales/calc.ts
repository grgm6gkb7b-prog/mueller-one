import Decimal from "decimal.js";

/**
 * Rechenregeln für Angebote und Kundenaufträge – reine Funktionen ohne Datenbankzugriff.
 * Mengen sind Dezimalstrings in der Basiseinheit des Artikels, Preise brutto je Basiseinheit.
 *
 *   Positionsbetrag brutto = Menge × Preis × (1 − Rabatt %), kaufmännisch auf Cent gerundet
 *   Netto und Umsatzsteuer je Steuersatz aus der Summe der Bruttobeträge (wie auf einer Kassenquittung)
 *   offen      = bestellt − ausgegeben
 *   Fehlmenge  = offen − reserviert (nie negativ)
 *   zu bestellen = Fehlmenge − bereits für den Auftrag bestellt (nie negativ)
 */

type Num = string | Decimal;
const d = (v: Num) => (v instanceof Decimal ? v : new Decimal(v));
const q3 = (v: Decimal) => v.toFixed(3);
const max0 = (v: Decimal) => Decimal.max(v, 0);

/** Positionsbetrag brutto nach Rabatt, auf Cent gerundet */
export function lineGross(quantity: Num, unitPrice: Num, discountPercent: Num = "0"): string {
  const factor = new Decimal(1).minus(d(discountPercent).div(100));
  return d(quantity).mul(d(unitPrice)).mul(factor).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

/** Preis je Einheit nach Rabatt (4 Nachkommastellen, nur zur Anzeige) */
export function effectiveUnitPrice(unitPrice: Num, discountPercent: Num = "0"): string {
  return d(unitPrice).mul(new Decimal(1).minus(d(discountPercent).div(100))).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4);
}

export type TaxGroup = { ratePercent: string; gross: string; net: string; tax: string };
export type OrderTotals = { gross: string; net: string; tax: string; discount: string; groups: TaxGroup[] };

/**
 * Summen eines Auftrags. Netto und Steuer werden je Steuersatz aus der Bruttosumme der Gruppe
 * berechnet (Steuer = Brutto − Brutto / (1 + Satz)); so stimmen Brutto, Netto und Steuer immer überein.
 */
export function orderTotals(lines: { quantity: Num; unitPrice: Num; discountPercent: Num; taxRatePercent: Num }[]): OrderTotals {
  const groups = new Map<string, Decimal>();
  let discount = new Decimal(0);
  for (const l of lines) {
    const rate = d(l.taxRatePercent).toFixed(2);
    const gross = d(lineGross(l.quantity, l.unitPrice, l.discountPercent));
    groups.set(rate, (groups.get(rate) ?? new Decimal(0)).plus(gross));
    discount = discount.plus(d(lineGross(l.quantity, l.unitPrice, "0")).minus(gross));
  }
  const list: TaxGroup[] = [...groups.entries()]
    .sort(([a], [b]) => Number(b) - Number(a))
    .map(([rate, gross]) => {
      const net = gross.div(new Decimal(1).plus(d(rate).div(100))).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      return { ratePercent: rate, gross: gross.toFixed(2), net: net.toFixed(2), tax: gross.minus(net).toFixed(2) };
    });
  const sum = (k: "gross" | "net" | "tax") => list.reduce((s, g) => s.plus(g[k]), new Decimal(0)).toFixed(2);
  return { gross: sum("gross"), net: sum("net"), tax: sum("tax"), discount: discount.toFixed(2), groups: list };
}

/** Offene Menge einer Position (bestellt − ausgegeben) */
export function openQuantity(quantity: Num, delivered: Num): string {
  return q3(max0(d(quantity).minus(d(delivered))));
}

/** Fehlmenge: offene Menge, die noch nicht reserviert ist */
export function shortfall(quantity: Num, delivered: Num, reserved: Num): string {
  return q3(max0(d(quantity).minus(d(delivered)).minus(d(reserved))));
}

/** Noch beim Lieferanten zu bestellen: Fehlmenge abzüglich der bereits für den Auftrag bestellten Menge */
export function toProcure(shortfallQuantity: Num, onOrder: Num): string {
  return q3(max0(d(shortfallQuantity).minus(d(onOrder))));
}

export type FulfillmentLine = { quantity: Num; delivered: Num; reserved: Num };
export type FulfillmentStatus = "CONFIRMED" | "READY" | "PARTIALLY_DELIVERED" | "COMPLETED";

/**
 * Status eines bestätigten Auftrags aus Mengen:
 * alles ausgegeben → abgeschlossen; etwas ausgegeben → teilweise ausgegeben;
 * alles Offene reserviert → bereit; sonst bestätigt (wartet auf Ware).
 */
export function fulfillmentStatus(lines: FulfillmentLine[]): FulfillmentStatus {
  if (lines.length && lines.every((l) => d(l.delivered).gte(l.quantity))) return "COMPLETED";
  if (lines.some((l) => d(l.delivered).gt(0))) return "PARTIALLY_DELIVERED";
  if (lines.length && lines.every((l) => d(shortfall(l.quantity, l.delivered, l.reserved)).isZero())) return "READY";
  return "CONFIRMED";
}

/** true, wenn alle noch offenen Mengen reserviert sind (abhol- bzw. lieferbereit) */
export function allReserved(lines: FulfillmentLine[]): boolean {
  const open = lines.filter((l) => d(openQuantity(l.quantity, l.delivered)).gt(0));
  return open.length > 0 && open.every((l) => d(shortfall(l.quantity, l.delivered, l.reserved)).isZero());
}

export type Allocation = { locationId: string; quantity: string };

/**
 * Verteilt eine Menge auf Lagerplätze mit freiem Bestand: zuerst der bevorzugte Lagerplatz, dann die
 * Plätze mit dem größten freien Bestand (wenige Reservierungen, kurze Wege). Negative oder leere
 * Bestände werden übersprungen. Das Ergebnis kann kleiner als der Bedarf sein.
 */
export function allocate(need: Num, balances: { locationId: string; free: Num }[], preferredLocationId?: string | null): Allocation[] {
  let rest = d(need);
  const result: Allocation[] = [];
  const sorted = balances
    .filter((b) => d(b.free).gt(0))
    .sort((a, b) => (a.locationId === preferredLocationId ? -1 : b.locationId === preferredLocationId ? 1 : d(b.free).cmp(d(a.free)) || a.locationId.localeCompare(b.locationId)));
  for (const b of sorted) {
    if (rest.lte(0)) break;
    const take = Decimal.min(rest, d(b.free));
    result.push({ locationId: b.locationId, quantity: q3(take) });
    rest = rest.minus(take);
  }
  return result;
}

/**
 * Teilt eine auszugebende Menge auf vorhandene Reservierungen auf (älteste zuerst). Eine nur teilweise
 * genutzte Reservierung wird geteilt: der Rest bleibt als neue Reservierung bestehen.
 */
export function consumeReservations(quantity: Num, reservations: { id: string; quantity: Num }[]): { id: string; take: string; remainder: string }[] {
  let rest = d(quantity);
  const out: { id: string; take: string; remainder: string }[] = [];
  for (const r of reservations) {
    if (rest.lte(0)) break;
    const take = Decimal.min(rest, d(r.quantity));
    out.push({ id: r.id, take: q3(take), remainder: q3(d(r.quantity).minus(take)) });
    rest = rest.minus(take);
  }
  return out;
}

export type SalesLineHint = { code: "BELOW_LIST_PRICE" | "NO_LIST_PRICE" | "PHASE_OUT" | "NOT_SALEABLE" | "NO_STOCK"; message: string };

/** Hinweise zu einer Angebots- oder Auftragsposition (keine Fehler: Verkauf entscheidet) */
export function salesLineHints(input: { unitPrice: string; discountPercent: string; listPrice: string | null; productStatus: string; free: string; quantity: string }): SalesLineHint[] {
  const hints: SalesLineHint[] = [];
  const eff = d(effectiveUnitPrice(input.unitPrice, input.discountPercent));
  if (input.listPrice === null) hints.push({ code: "NO_LIST_PRICE", message: "Für den Artikel ist kein gültiger Verkaufspreis gepflegt." });
  else if (eff.lt(input.listPrice)) {
    const pct = d(input.listPrice).isZero() ? new Decimal(0) : new Decimal(1).minus(eff.div(input.listPrice)).mul(100);
    hints.push({ code: "BELOW_LIST_PRICE", message: `${pct.toDecimalPlaces(1).toString().replace(".", ",")} % unter dem Regalpreis ${d(input.listPrice).toFixed(2).replace(".", ",")} €.` });
  }
  if (input.productStatus === "PHASE_OUT") hints.push({ code: "PHASE_OUT", message: "Auslaufartikel." });
  if (input.productStatus === "BLOCKED" || input.productStatus === "DELISTED") hints.push({ code: "NOT_SALEABLE", message: "Artikel ist gesperrt oder ausgelistet." });
  if (d(input.free).lt(input.quantity)) hints.push({ code: "NO_STOCK", message: `Nur ${fmt(Decimal.max(d(input.free), 0))} frei im Markt – Rest muss beschafft werden.` });
  return hints;
}

function fmt(v: Num): string {
  return Number(d(v).toFixed(3)).toLocaleString("de-DE", { maximumFractionDigits: 3 });
}
