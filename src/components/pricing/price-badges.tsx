import { Badge } from "@/components/ui/badge";
import { PRICE_STATUS_LABELS } from "@/modules/pricing/schema";
import { fmtPercent } from "@/modules/pricing/evaluate";

export const FLAG_TEXT: Record<string, { text: string; variant: "danger" | "warning" | "neutral" }> = {
  NEGATIVE_MARGIN: { text: "Negative Marge", variant: "danger" },
  NO_COST: { text: "Kein EK", variant: "warning" },
  NO_PRICE: { text: "Kein VK", variant: "warning" },
  NO_TAX: { text: "Kein Steuerschlüssel", variant: "danger" },
  BELOW_TARGET: { text: "Unter Zielspanne", variant: "neutral" },
};

export function MarginValue({ value, target }: { value: string | null; target?: string }) {
  if (value === null) return <span className="text-muted-foreground">–</span>;
  const n = Number(value);
  const cls = n < 0 ? "text-danger font-medium" : target !== undefined && n < Number(target) ? "text-warning" : "text-success";
  return <span className={`tabular-nums ${cls}`}>{fmtPercent(value)}</span>;
}

const PHASE: Record<string, { text: string; variant: "success" | "accent" | "warning" | "neutral" | "outline" }> = {
  CURRENT: { text: "Gültig", variant: "success" },
  SCHEDULED: { text: "Geplant", variant: "accent" },
  PENDING: { text: "Wartet auf Freigabe", variant: "warning" },
  PAST: { text: "Abgelaufen", variant: "outline" },
};

export function PriceStatusBadge({ status, phase }: { status: string; phase: string }) {
  if (status === "APPROVED") {
    const p = PHASE[phase] ?? PHASE.PAST;
    return <Badge variant={p.variant}>{p.text}</Badge>;
  }
  return <Badge variant={status === "PENDING_APPROVAL" ? "warning" : status === "REJECTED" ? "danger" : "outline"}>{PRICE_STATUS_LABELS[status] ?? status}</Badge>;
}
