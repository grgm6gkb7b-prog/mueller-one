/**
 * Anzeigetexte und Vorgaben des Flächenmanagements (ohne Serverabhängigkeiten, auch in
 * Client-Komponenten nutzbar).
 */

export const FIXTURE_TYPES = ["SHELF", "GONDOLA", "END_CAP", "TABLE", "PALLET", "OUTDOOR"] as const;
export type FixtureType = (typeof FIXTURE_TYPES)[number];

export const FIXTURE_TYPE_LABELS: Record<FixtureType, string> = {
  SHELF: "Wandregal",
  GONDOLA: "Gondel",
  END_CAP: "Kopfregal",
  TABLE: "Tisch / Schütte",
  PALLET: "Palettenplatz",
  OUTDOOR: "Außenfläche",
};

/** Vorgaben für die Facing-Bewertung (Annahme A38) */
export const SPACE_RULES = {
  /** Absatz der letzten Tage als Grundlage */
  salesDays: 90,
  /** Regalkapazität reicht kürzer: zu wenige Facings (mehrmals täglich nachfüllen) */
  minReachDays: 3,
  /** Zielreichweite für den Facing-Vorschlag (eine Woche) */
  targetReachDays: 7,
  /** Regalkapazität reicht länger: zu viele Facings (bei mehr als einem Facing) */
  maxReachDays: 60,
} as const;

export const ADVICE_LABELS = {
  LOW: "Zu wenige Facings",
  HIGH: "Zu viele Facings",
  NOT_SALEABLE: "Nicht verkaufbar",
  NO_SALES: "Kein Absatz",
} as const;
export type Advice = keyof typeof ADVICE_LABELS;

export const SPACE_ACTION_LABELS: Record<string, string> = {
  CREATE: "Regal angelegt",
  UPDATE: "Regal geändert",
  DELETE: "Regal gelöscht",
  PLACE: "Artikel platziert",
  PLACEMENT_UPDATE: "Platzierung geändert",
  PLACEMENT_REMOVE: "Platzierung entfernt",
};
