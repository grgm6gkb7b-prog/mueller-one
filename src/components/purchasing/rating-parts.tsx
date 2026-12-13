import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { GRADE_LABELS, type Criterion, type Grade, type IncidentKind } from "@/modules/purchasing/rating-calc";

export const GRADE_VARIANT: Record<Grade, "success" | "warning" | "danger"> = { A: "success", B: "warning", C: "danger" };
const GRADE_ICON = { A: CircleCheck, B: TriangleAlert, C: CircleAlert } as const;

export const INCIDENT_LABELS: Record<IncidentKind, string> = { LATE: "Verspätung", QUANTITY: "Menge", QUALITY: "Qualität", RETURN: "Mängelretoure", INVOICE: "Rechnung" };

export const fmtScore = (s: string | null) => (s === null ? "–" : Number(s).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
export const fmtRate = (r: string | null) => (r === null ? "–" : `${(Number(r) * 100).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`);

/** Note mit Symbol und Text (nie nur Farbe) */
export function GradeBadge({ grade, provisional }: { grade: Grade | null; provisional?: boolean }) {
  if (!grade) return <Badge>keine Daten</Badge>;
  const Icon = GRADE_ICON[grade];
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge variant={GRADE_VARIANT[grade]} className="gap-1"><Icon className="size-3.5" aria-hidden />{GRADE_LABELS[grade]}</Badge>
      {provisional && <Badge variant="outline">vorläufig</Badge>}
    </span>
  );
}

/** Quote mit Datenbasis, z. B. „91,7 % (11 von 12)“ */
export function CriterionValue({ c }: { c: Criterion }) {
  if (c.rate === null) return <span className="text-muted-foreground">keine Daten</span>;
  return (
    <span className="whitespace-nowrap tabular-nums">
      {fmtRate(c.rate)} <span className="text-xs text-muted-foreground">({c.good} von {c.total})</span>
    </span>
  );
}

/** Punktzahl 0–100 als schmaler Balken mit Zahl */
export function ScoreBar({ score }: { score: string | null }) {
  if (score === null) return <span className="text-muted-foreground">–</span>;
  const n = Number(score);
  return (
    <span className="inline-flex items-center gap-2">
      <span className="h-1.5 w-20 overflow-hidden rounded-full bg-muted" aria-hidden>
        <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.max(0, Math.min(100, n))}%` }} />
      </span>
      <span className="font-medium tabular-nums">{fmtScore(score)}</span>
    </span>
  );
}
