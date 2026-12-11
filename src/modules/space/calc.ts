import Decimal from "decimal.js";
import { SPACE_RULES, type Advice } from "./labels";

/**
 * Reine Rechenfunktionen des Flächenmanagements (ohne Datenbank, unit-getestet).
 */

export const capacity = (facings: number, unitsPerFacing: number) => facings * unitsPerFacing;

/** Belegte Breite eines Regalbodens; null, wenn für eine Platzierung keine Breite erfasst ist */
export function shelfUsage(placements: { facings: number; facingWidthCm: number | null }[], widthCm: number) {
  const known = placements.every((p) => p.facingWidthCm !== null);
  const used = placements.reduce((s, p) => s + p.facings * (p.facingWidthCm ?? 0), 0);
  return { usedCm: used, complete: known, percent: widthCm > 0 ? Math.round((used / widthCm) * 100) : 0, overfull: used > widthCm };
}

/** Tage, die die Regalkapazität beim durchschnittlichen Absatz reicht; null ohne Absatz */
export function reachDays(cap: number, dailySales: Decimal.Value): number | null {
  const d = new Decimal(dailySales);
  if (d.lte(0)) return null;
  return new Decimal(cap).div(d).toDecimalPlaces(1).toNumber();
}

/** Facings für die Zielreichweite (mindestens eins) */
export function suggestedFacings(dailySales: Decimal.Value, unitsPerFacing: number, targetDays: number = SPACE_RULES.targetReachDays): number {
  const need = new Decimal(dailySales).mul(targetDays).div(Math.max(unitsPerFacing, 1));
  return Math.min(99, Math.max(1, need.ceil().toNumber()));
}

export function facingAdvice(input: { productStatus: string; dailySales: Decimal.Value; capacity: number; facings: number }): Advice | null {
  if (input.productStatus === "BLOCKED" || input.productStatus === "DELISTED") return "NOT_SALEABLE";
  const reach = reachDays(input.capacity, input.dailySales);
  if (reach === null) return "NO_SALES";
  if (reach < SPACE_RULES.minReachDays) return "LOW";
  if (reach > SPACE_RULES.maxReachDays && input.facings > 1) return "HIGH";
  return null;
}

export type Rect = { id: string; x: number; y: number; widthCm: number; depthCm: number; rotation: number };

/** Grundriss im Plan: bei 90° Drehung sind Breite und Tiefe vertauscht */
export function footprint(r: Rect) {
  return r.rotation === 90 ? { x: r.x, y: r.y, w: r.depthCm, h: r.widthCm } : { x: r.x, y: r.y, w: r.widthCm, h: r.depthCm };
}

/** Paare sich überschneidender Regale (Berührung an der Kante zählt nicht) */
export function overlaps(rects: Rect[]): [string, string][] {
  const out: [string, string][] = [];
  const f = rects.map((r) => ({ id: r.id, ...footprint(r) }));
  for (let i = 0; i < f.length; i++) {
    for (let j = i + 1; j < f.length; j++) {
      const a = f[i];
      const b = f[j];
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) out.push([a.id, b.id]);
    }
  }
  return out;
}

export function insideFloor(r: Rect, floor: { widthCm: number; depthCm: number } | null): boolean {
  if (!floor) return true;
  const fp = footprint(r);
  return fp.x + fp.w <= floor.widthCm && fp.y + fp.h <= floor.depthCm;
}

/** Umsatz je Regalmeter (Frontlänge in Metern) */
export function revenuePerMeter(revenue: Decimal.Value, widthCm: number): string {
  if (widthCm <= 0) return "0.00";
  return new Decimal(revenue).div(new Decimal(widthCm).div(100)).toDecimalPlaces(2).toFixed(2);
}
