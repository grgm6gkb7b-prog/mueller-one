/**
 * Ausgabekanäle für Preisauszeichnung.
 *
 * Umgesetzt ist nur der PDF-Druck (src/modules/labels/pdf.ts, genutzt von printJob).
 * Elektronische Preisschilder (ESL) sind vorbereitet, aber NICHT angebunden: Der
 * Hersteller/das System ist offen (siehe docs/00, offene Entscheidung E11). Ein künftiger
 * Adapter erhält dieselben Etiketteninhalte (LabelData-Schnappschüsse) wie der PDF-Druck
 * und meldet je Artikel zurück, ob das Schild aktualisiert wurde. Die Bestätigung
 * „Auszeichnung erledigt“ kann dann automatisch statt manuell erfolgen.
 */
import type { LabelData } from "./layout";

export type LabelOutputItem = { productId: string; priceId: string | null; data: LabelData };

export type LabelOutputResult = {
  /** Artikel, deren Schild nachweislich aktualisiert wurde */
  updated: string[];
  /** Artikel mit Fehler (z. B. kein Schild zugeordnet, Funk nicht erreichbar) */
  failed: { productId: string; reason: string }[];
};

/** Vertrag für einen ESL-Adapter (noch keine Implementierung). */
export interface ElectronicShelfLabelAdapter {
  /** Kennung des Systems, z. B. Herstellername */
  readonly system: string;
  /** Überträgt Etiketteninhalte idempotent (Schlüssel: priceId + productId). */
  push(items: LabelOutputItem[], opts: { idempotencyKey: string }): Promise<LabelOutputResult>;
}
