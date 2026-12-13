import type { Unit } from "@/modules/bi/catalog";

/** Anzeige eines Kennzahlwerts je Einheit (deutsche Schreibweise) */
export function formatKpi(value: string | null, unit: Unit): string {
  if (value === null) return "–";
  const n = Number(value);
  switch (unit) {
    case "EUR":
      return n.toLocaleString("de-DE", { style: "currency", currency: "EUR" });
    case "PERCENT":
      return `${(n * 100).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;
    case "COUNT":
      return Math.round(n).toLocaleString("de-DE");
    case "FACTOR":
      return `${n.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ×`;
    case "POINTS":
      return `${n.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} Pkt.`;
  }
}

export type Delta = { text: string; direction: "up" | "down" | "flat"; tone: "good" | "bad" | "neutral" };

/** Veränderung zur Vorperiode: Prozent (Beträge, Anzahl, Faktor) oder Prozentpunkte (Quoten) */
export function deltaOf(value: string | null, previous: string | null, unit: Unit, better: "higher" | "lower" | null): Delta | null {
  if (value === null || previous === null) return null;
  const v = Number(value);
  const p = Number(previous);
  let diff: number;
  let text: string;
  if (unit === "PERCENT") {
    diff = (v - p) * 100;
    text = `${diff > 0 ? "+" : diff < 0 ? "−" : "±"}${Math.abs(diff).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} Pp.`;
  } else {
    if (p === 0) return v === 0 ? { text: "±0 %", direction: "flat", tone: "neutral" } : null;
    diff = ((v - p) / Math.abs(p)) * 100;
    text = `${diff > 0 ? "+" : diff < 0 ? "−" : "±"}${Math.abs(diff).toLocaleString("de-DE", { maximumFractionDigits: 1 })} %`;
  }
  const direction = Math.abs(diff) < 0.05 ? "flat" : diff > 0 ? "up" : "down";
  const tone = direction === "flat" || !better ? "neutral" : (direction === "up") === (better === "higher") ? "good" : "bad";
  return { text, direction, tone };
}

export const formatDay = (day: string) => day.split("-").reverse().join(".");
