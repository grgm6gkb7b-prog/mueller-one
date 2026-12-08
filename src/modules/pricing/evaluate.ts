import { abs, changePercent, compare, floorGross, grossToNet, marginPercent, markupPercent, subtract as subtractExact } from "./calc";

/**
 * Prüft einen geplanten Verkaufspreis: Warnungen (negative Marge, fehlender EK, Preisuntergrenze,
 * Zielspanne) und ob eine Freigabe nach dem Vier-Augen-Prinzip nötig ist. Reine Funktion –
 * wird im Kalkulator (Browser) und beim Speichern (Server) identisch verwendet.
 */
export type IssueSeverity = "error" | "warning" | "info";
export type PriceIssueCode = "NO_COST" | "NEGATIVE_MARGIN" | "BELOW_FLOOR" | "BELOW_TARGET" | "LARGE_CHANGE" | "ALWAYS_APPROVAL";

export type PriceIssue = { code: PriceIssueCode; severity: IssueSeverity; message: string; requiresApproval: boolean };

export type EvaluateInput = {
  grossPrice: string;
  taxRatePercent: string;
  landedCost: string | null;
  previousGrossPrice: string | null;
  targetMarginPercent: string;
  minMarginPercent: string;
  minPriceGross: string | null;
  approvalThresholdPercent: string;
  approvalAlways: boolean;
};

export type Evaluation = {
  netPrice: string;
  marginPercent: string | null;
  markupPercent: string | null;
  grossProfit: string | null;
  floorGross: string | null;
  changePercent: string | null;
  issues: PriceIssue[];
  requiresApproval: boolean;
};

export function fmtNumber(value: string | null | undefined, digits = 2): string {
  if (value === null || value === undefined) return "–";
  const n = Number(value);
  return n.toLocaleString("de-DE", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
export const fmtMoney = (v: string | null | undefined) => (v === null || v === undefined ? "–" : `${fmtNumber(v, 2)} €`);
export const fmtPercent = (v: string | null | undefined, digits = 1) => (v === null || v === undefined ? "–" : `${fmtNumber(v, digits)} %`);

export function evaluatePrice(input: EvaluateInput): Evaluation {
  const issues: PriceIssue[] = [];
  const netPrice = grossToNet(input.grossPrice, input.taxRatePercent);
  const cost = input.landedCost;

  let margin: string | null = null;
  let markup: string | null = null;
  let grossProfit: string | null = null;
  let floor: string | null = input.minPriceGross;

  if (cost === null) {
    issues.push({
      code: "NO_COST",
      severity: "warning",
      message: "Kein Einkaufspreis hinterlegt – Marge und Preisuntergrenze können nicht geprüft werden.",
      requiresApproval: true,
    });
  } else {
    margin = marginPercent(netPrice, cost);
    markup = markupPercent(netPrice, cost);
    grossProfit = subtractExact(netPrice, cost);
    if (compare(netPrice, cost) < 0) {
      issues.push({
        code: "NEGATIVE_MARGIN",
        severity: "error",
        message: `Negative Marge: Der Netto-VK von ${fmtMoney(netPrice)} liegt unter dem Einstandspreis von ${fmtMoney(cost)}.`,
        requiresApproval: true,
      });
    }
    if (floor === null) floor = floorGross(cost, input.minMarginPercent, input.taxRatePercent);
    if (margin !== null && compare(margin, input.targetMarginPercent) < 0 && compare(netPrice, cost) >= 0) {
      issues.push({
        code: "BELOW_TARGET",
        severity: "info",
        message: `Die Handelsspanne von ${fmtPercent(margin)} liegt unter der Zielspanne von ${fmtPercent(input.targetMarginPercent)}.`,
        requiresApproval: false,
      });
    }
  }

  if (floor !== null && compare(input.grossPrice, floor) < 0 && !issues.some((i) => i.code === "NEGATIVE_MARGIN")) {
    issues.push({
      code: "BELOW_FLOOR",
      severity: "warning",
      message: `Der Preis liegt unter der Preisuntergrenze von ${fmtMoney(floor)}.`,
      requiresApproval: true,
    });
  }

  const change = input.previousGrossPrice ? changePercent(input.previousGrossPrice, input.grossPrice) : null;
  if (change !== null && compare(abs(change), input.approvalThresholdPercent) >= 0) {
    issues.push({
      code: "LARGE_CHANGE",
      severity: "warning",
      message: `Die Preisänderung von ${fmtPercent(change)} erreicht die Freigabeschwelle von ${fmtPercent(input.approvalThresholdPercent)}.`,
      requiresApproval: true,
    });
  }

  if (input.approvalAlways) {
    issues.push({ code: "ALWAYS_APPROVAL", severity: "info", message: "Laut Einstellung benötigt jede Preisänderung eine Freigabe.", requiresApproval: true });
  }

  return {
    netPrice,
    marginPercent: margin,
    markupPercent: markup,
    grossProfit,
    floorGross: floor,
    changePercent: change,
    issues,
    requiresApproval: issues.some((i) => i.requiresApproval),
  };
}
