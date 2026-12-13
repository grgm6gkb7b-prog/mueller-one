/**
 * Lagerplätze in Serie: erzeugt Lagerplatznummern nach dem Schema Gang-Regal[-Fach], z. B. A-01-01 bis
 * C-05-04. Gänge als Buchstaben (A–Z) oder Zahlen, Regale und Fächer als Zahlen mit zwei Stellen.
 */

export const MAX_SERIES = 2000;

export type SeriesSpec = { aisleFrom: string; aisleTo: string; rackFrom: number; rackTo: number; levelFrom: number | null; levelTo: number | null };
export type SeriesResult = { ok: true; codes: string[] } | { ok: false; field: keyof SeriesSpec; message: string };

const pad = (n: number) => String(n).padStart(2, "0");

function aisles(from: string, to: string): string[] | string {
  const a = from.trim().toUpperCase();
  const b = to.trim().toUpperCase();
  if (/^[A-Z]$/.test(a) && /^[A-Z]$/.test(b)) {
    if (b < a) return "Der letzte Gang liegt vor dem ersten.";
    return Array.from({ length: b.charCodeAt(0) - a.charCodeAt(0) + 1 }, (_, i) => String.fromCharCode(a.charCodeAt(0) + i));
  }
  if (/^\d{1,3}$/.test(a) && /^\d{1,3}$/.test(b)) {
    const x = Number(a);
    const y = Number(b);
    if (y < x) return "Der letzte Gang liegt vor dem ersten.";
    return Array.from({ length: y - x + 1 }, (_, i) => pad(x + i));
  }
  return "Gänge bitte als einzelne Buchstaben (A–Z) oder als Zahlen (1–999) angeben, beide gleich.";
}

export function generateLocationCodes(s: SeriesSpec): SeriesResult {
  const list = aisles(s.aisleFrom, s.aisleTo);
  if (typeof list === "string") return { ok: false, field: "aisleTo", message: list };
  if (s.rackTo < s.rackFrom) return { ok: false, field: "rackTo", message: "Das letzte Regal liegt vor dem ersten." };
  const withLevel = s.levelFrom !== null || s.levelTo !== null;
  if (withLevel && (s.levelFrom === null || s.levelTo === null)) return { ok: false, field: s.levelFrom === null ? "levelFrom" : "levelTo", message: "Bitte erstes und letztes Fach angeben oder beide leer lassen." };
  if (withLevel && s.levelTo! < s.levelFrom!) return { ok: false, field: "levelTo", message: "Das letzte Fach liegt vor dem ersten." };
  const levels = withLevel ? s.levelTo! - s.levelFrom! + 1 : 1;
  const total = list.length * (s.rackTo - s.rackFrom + 1) * levels;
  if (total > MAX_SERIES) return { ok: false, field: "rackTo", message: `Die Serie ergibt ${total.toLocaleString("de-DE")} Lagerplätze; höchstens ${MAX_SERIES.toLocaleString("de-DE")} auf einmal.` };
  const codes: string[] = [];
  for (const a of list) {
    for (let r = s.rackFrom; r <= s.rackTo; r++) {
      if (!withLevel) codes.push(`${a}-${pad(r)}`);
      else for (let l = s.levelFrom!; l <= s.levelTo!; l++) codes.push(`${a}-${pad(r)}-${pad(l)}`);
    }
  }
  return { ok: true, codes };
}
