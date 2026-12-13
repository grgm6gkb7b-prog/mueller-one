import { ArrowDownRight, ArrowRight, ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Unit } from "@/modules/bi/catalog";
import { deltaOf, formatDay } from "./format";

/** Veränderung zur Vorperiode mit Pfeil und Wort (nie nur Farbe) */
export function DeltaBadge({ value, previous, unit, better, previousLabel }: { value: string | null; previous: string | null; unit: Unit; better: "higher" | "lower" | null; previousLabel: string }) {
  const d = deltaOf(value, previous, unit, better);
  if (!d) return <span className="text-xs text-muted-foreground">kein Vergleich mit {previousLabel}</span>;
  const Icon = d.direction === "up" ? ArrowUpRight : d.direction === "down" ? ArrowDownRight : ArrowRight;
  const word = d.tone === "good" ? "besser" : d.tone === "bad" ? "schlechter" : "";
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-x-1 text-xs", d.tone === "good" ? "text-success" : d.tone === "bad" ? "text-danger" : "text-muted-foreground")}>
      <Icon className="size-3.5" aria-hidden />
      <span className="whitespace-nowrap">{d.text}</span>
      <span className="text-muted-foreground">ggü. {previousLabel}{word && ` (${word})`}</span>
    </span>
  );
}

export const periodLabel = (f: { from: string; to: string }) => `${formatDay(f.from)}–${formatDay(f.to)}`;
