import Decimal from "decimal.js";

/**
 * Rechnungsprüfung (dreifacher Abgleich) – reine Funktionen ohne Datenbankzugriff.
 *
 * Je Rechnungsposition wird geprüft:
 *   Menge:  bereits berechnet (andere Rechnungen) + diese Rechnung ≤ berechenbar
 *           (berechenbar = gelieferte Menge − an den Lieferanten zurückgesandte Menge)
 *   Preis:  Rechnungspreis ≤ Bestellpreis, oder die Abweichung liegt in der Toleranz
 *           (höchstens x % je Basiseinheit UND höchstens y € Mehrbetrag für die Position)
 *   Bezug:  Position ohne Bestellposition = nicht bestellt
 * Dazu kommen Fracht und Zuschläge (nicht bestellt) und der Abgleich der Rechnungssumme.
 *
 * Mindermengen und günstigere Preise sind keine Abweichung (Teilrechnung, Preisvorteil) und
 * werden nur als Hinweis gezeigt. Steuer: je Steuersatz auf die Nettosumme, kaufmännisch gerundet.
 */

type Num = string | Decimal;
const d = (v: Num) => (v instanceof Decimal ? v : new Decimal(v));
const money = (v: Decimal) => v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const fmtQty = (v: Num) => Number(d(v).toFixed(3)).toLocaleString("de-DE", { maximumFractionDigits: 3 });
const fmtEur = (v: Num) => Number(d(v).toFixed(2)).toLocaleString("de-DE", { style: "currency", currency: "EUR" });

/** Steuersatz für Fracht und Zuschläge (Regelsteuersatz) */
export const SURCHARGE_TAX_RATE = "19.00";
/** Rundungstoleranz für den Abgleich der Rechnungssumme */
export const TOTAL_TOLERANCE = "0.05";

export type InvoiceLineInput = {
  lineNo: number;
  articleNumber: string;
  quantity: string;
  unitPrice: string;
  taxRatePercent: string;
  /** Bezug zur Bestellung; null = nicht bestellt */
  order: {
    orderedQuantity: string;
    orderPrice: string;
    /** gelieferte Menge abzüglich Rücksendungen */
    billableQuantity: string;
    /** in anderen abgeschlossenen Rechnungen bereits berechnet */
    invoicedElsewhere: string;
  } | null;
};

export type Tolerance = { percent: string; amount: string };

export type DeviationCode = "NOT_ORDERED" | "QUANTITY_OVER_DELIVERED" | "PRICE_ABOVE_ORDER" | "SURCHARGE";
export type HintCode = "QUANTITY_PARTIAL" | "PRICE_BELOW_ORDER" | "PRICE_WITHIN_TOLERANCE";

export type Deviation = { code: DeviationCode; lineNo: number | null; articleNumber: string | null; message: string; amount: string };
export type Hint = { code: HintCode; lineNo: number; message: string };

export type LineMatch = {
  lineNo: number;
  net: string;
  /** noch berechenbare Menge vor dieser Rechnung */
  openToInvoice: string | null;
  priceDiff: string | null;
  priceDiffPercent: string | null;
  deviations: Deviation[];
  hints: Hint[];
};

export type InvoiceMatch = {
  lines: LineMatch[];
  taxGroups: { ratePercent: string; net: string; tax: string }[];
  net: string;
  tax: string;
  gross: string;
  /** Rechnungsbetrag laut Beleg minus berechnete Summe; null = nicht erfasst */
  totalDifference: string | null;
  totalMatches: boolean;
  deviations: Deviation[];
  /** Mehrbetrag gegenüber Bestellung und Lieferung (netto) */
  deviationAmount: string;
};

export function matchLine(line: InvoiceLineInput, tolerance: Tolerance): LineMatch {
  const qty = d(line.quantity);
  const price = d(line.unitPrice);
  const net = money(qty.mul(price));
  const deviations: Deviation[] = [];
  const hints: Hint[] = [];
  const at = { lineNo: line.lineNo, articleNumber: line.articleNumber };
  if (!line.order) {
    deviations.push({ code: "NOT_ORDERED", ...at, message: `Pos. ${line.lineNo} (${line.articleNumber}) wurde nicht bestellt.`, amount: net.toFixed(2) });
    return { lineNo: line.lineNo, net: net.toFixed(2), openToInvoice: null, priceDiff: null, priceDiffPercent: null, deviations, hints };
  }
  const o = line.order;
  const open = Decimal.max(d(o.billableQuantity).minus(o.invoicedElsewhere), 0);
  const orderPrice = d(o.orderPrice);

  // Menge: mehr berechnet als geliefert (abzüglich Rücksendungen und bereits berechneter Menge)
  const over = qty.minus(open);
  if (over.gt(0)) {
    deviations.push({
      code: "QUANTITY_OVER_DELIVERED",
      ...at,
      message: `Pos. ${line.lineNo} (${line.articleNumber}): ${fmtQty(qty)} berechnet, aber nur ${fmtQty(open)} geliefert und noch nicht berechnet.`,
      amount: money(over.mul(price)).toFixed(2),
    });
  } else if (qty.lt(open)) {
    hints.push({ code: "QUANTITY_PARTIAL", lineNo: line.lineNo, message: `Teilrechnung: ${fmtQty(open.minus(qty))} geliefert, aber noch nicht berechnet.` });
  }

  // Preis je Basiseinheit gegenüber der Bestellung
  const diff = price.minus(orderPrice);
  const diffPercent = orderPrice.isZero() ? (diff.isZero() ? new Decimal(0) : null) : diff.div(orderPrice).mul(100);
  if (diff.gt(0)) {
    const extra = money(diff.mul(qty));
    const within = diffPercent !== null && diffPercent.lte(tolerance.percent) && extra.lte(tolerance.amount);
    if (within) {
      hints.push({ code: "PRICE_WITHIN_TOLERANCE", lineNo: line.lineNo, message: `Preis ${fmtEur(diff)} über Bestellung (${diffPercent!.toFixed(1).replace(".", ",")} %, ${fmtEur(extra)}), innerhalb der Toleranz.` });
    } else {
      deviations.push({
        code: "PRICE_ABOVE_ORDER",
        ...at,
        message: `Pos. ${line.lineNo} (${line.articleNumber}): Preis ${fmtEur(price)} statt ${fmtEur(orderPrice)} laut Bestellung${diffPercent ? ` (+${diffPercent.toFixed(1).replace(".", ",")} %)` : ""}.`,
        amount: extra.toFixed(2),
      });
    }
  } else if (diff.lt(0)) {
    hints.push({ code: "PRICE_BELOW_ORDER", lineNo: line.lineNo, message: `Preis ${fmtEur(diff.abs())} unter Bestellung.` });
  }
  return { lineNo: line.lineNo, net: net.toFixed(2), openToInvoice: open.toFixed(3), priceDiff: diff.toFixed(4), priceDiffPercent: diffPercent?.toFixed(4) ?? null, deviations, hints };
}

export function matchInvoice(input: { lines: InvoiceLineInput[]; surchargeNet: string; printedGrossTotal: string | null; tolerance: Tolerance }): InvoiceMatch {
  const lines = input.lines.map((l) => matchLine(l, input.tolerance));
  const deviations = lines.flatMap((l) => l.deviations);
  const surcharge = money(d(input.surchargeNet || "0"));
  if (surcharge.gt(0)) deviations.push({ code: "SURCHARGE", lineNo: null, articleNumber: null, message: `Fracht/Zuschläge ${fmtEur(surcharge)} netto sind in der Bestellung nicht vereinbart.`, amount: surcharge.toFixed(2) });

  const groups = new Map<string, Decimal>();
  input.lines.forEach((l, i) => {
    const rate = d(l.taxRatePercent).toFixed(2);
    groups.set(rate, (groups.get(rate) ?? new Decimal(0)).plus(lines[i].net));
  });
  if (surcharge.gt(0)) groups.set(SURCHARGE_TAX_RATE, (groups.get(SURCHARGE_TAX_RATE) ?? new Decimal(0)).plus(surcharge));
  const taxGroups = [...groups.entries()]
    .sort((a, b) => Number(b[0]) - Number(a[0]))
    .map(([rate, net]) => ({ ratePercent: rate, net: net.toFixed(2), tax: money(net.mul(rate).div(100)).toFixed(2) }));
  const net = taxGroups.reduce((s, g) => s.plus(g.net), new Decimal(0));
  const tax = taxGroups.reduce((s, g) => s.plus(g.tax), new Decimal(0));
  const gross = net.plus(tax);
  const totalDifference = input.printedGrossTotal === null ? null : d(input.printedGrossTotal).minus(gross);
  return {
    lines,
    taxGroups,
    net: net.toFixed(2),
    tax: tax.toFixed(2),
    gross: gross.toFixed(2),
    totalDifference: totalDifference?.toFixed(2) ?? null,
    totalMatches: totalDifference !== null && totalDifference.abs().lte(TOTAL_TOLERANCE),
    deviations,
    deviationAmount: deviations.reduce((s, x) => s.plus(x.amount), new Decimal(0)).toFixed(2),
  };
}
