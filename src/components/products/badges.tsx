import { Badge } from "@/components/ui/badge";
import { STATUS_LABELS } from "@/modules/products/schema";
import { qualityLevel } from "@/modules/products/quality";

const statusVariant = {
  DRAFT: "neutral",
  ACTIVE: "success",
  PHASE_OUT: "warning",
  BLOCKED: "danger",
  DELISTED: "outline",
} as const;

export function StatusBadge({ status }: { status: string }) {
  const s = status as keyof typeof STATUS_LABELS;
  return <Badge variant={statusVariant[s] ?? "neutral"}>{STATUS_LABELS[s] ?? status}</Badge>;
}

export function QualityBadge({ score }: { score: number }) {
  const level = qualityLevel(score);
  const variant = level === "good" ? "success" : level === "medium" ? "warning" : "danger";
  const text = level === "good" ? "gut" : level === "medium" ? "mittel" : "mangelhaft";
  return (
    <Badge variant={variant} title={`Datenqualität ${score} von 100 (${text})`}>
      <span className="tabular-nums">{score}</span>
      <span className="sr-only"> von 100, {text}</span>
    </Badge>
  );
}
