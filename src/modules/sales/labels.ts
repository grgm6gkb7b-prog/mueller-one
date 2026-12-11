/**
 * Anzeigetexte für Kunden, Angebote und Kundenaufträge (ohne Serverabhängigkeiten, auch in
 * Client-Komponenten nutzbar).
 */
import type { CustomerOrderStatus } from "./schema";

export const SALES_STATUS_LABELS: Record<CustomerOrderStatus, string> = {
  QUOTE: "Angebot",
  DRAFT: "Auftrag in Erfassung",
  CONFIRMED: "Bestätigt, wartet auf Ware",
  READY: "Abhol- bzw. lieferbereit",
  PARTIALLY_DELIVERED: "Teilweise ausgegeben",
  COMPLETED: "Vollständig ausgegeben",
  CLOSED: "Abgeschlossen (Rest storniert)",
  CANCELLED: "Storniert",
};

export const SALES_STATUS_VARIANT: Record<CustomerOrderStatus, "neutral" | "accent" | "success" | "warning" | "danger" | "outline"> = {
  QUOTE: "neutral",
  DRAFT: "neutral",
  CONFIRMED: "warning",
  READY: "success",
  PARTIALLY_DELIVERED: "accent",
  COMPLETED: "success",
  CLOSED: "outline",
  CANCELLED: "outline",
};

/** Angebot oder Auftrag in Erfassung: Positionen änderbar, nichts reserviert */
export const EDITABLE_STATUSES = ["QUOTE", "DRAFT"] as const;
/** Bestätigte, noch offene Aufträge (Reservierung, Beschaffung, Ausgabe) */
export const ACTIVE_STATUSES = ["CONFIRMED", "READY", "PARTIALLY_DELIVERED"] as const;
export const DONE_STATUSES = ["COMPLETED", "CLOSED", "CANCELLED"] as const;

export const SALES_FILTERS = [
  { key: "OPEN", label: "Offen" },
  { key: "QUOTE", label: "Angebote" },
  { key: "DRAFT", label: "In Erfassung" },
  { key: "TO_PROCURE", label: "Ware fehlt" },
  { key: "READY", label: "Abholbereit" },
  { key: "OVERDUE", label: "Termin überschritten" },
  { key: "DONE", label: "Erledigt" },
  { key: "ALL", label: "Alle" },
] as const;

export const FULFILLMENT_LABELS = { PICKUP: "Abholung im Markt", DELIVERY: "Lieferung" } as const;
export const CUSTOMER_TYPE_LABELS = { PRIVATE: "Privatkunde", BUSINESS: "Gewerbekunde" } as const;

export const CUSTOMER_FIELD_LABELS: Record<string, string> = {
  type: "Kundenart",
  name: "Name",
  contactPerson: "Ansprechpartner",
  email: "E-Mail",
  phone: "Telefon",
  street: "Straße",
  postalCode: "PLZ",
  city: "Ort",
  country: "Land",
  vatId: "USt-IdNr.",
  note: "Notiz",
  isActive: "Aktiv",
};

export const SALES_ACTION_LABELS: Record<string, string> = {
  CREATE: "angelegt",
  UPDATE: "Kopfdaten geändert",
  ITEM_ADD: "Position hinzugefügt",
  ITEM_UPDATE: "Position geändert",
  ITEM_REMOVE: "Position entfernt",
  CONFIRM: "Auftrag bestätigt",
  RESERVE: "Ware reserviert",
  RESERVE_FROM_RECEIPT: "Ware aus Wareneingang reserviert",
  RELEASE_FROM_RECEIPT: "Reservierung durch Wareneingangs-Storno aufgelöst",
  PROCURE: "Ware beim Lieferanten bestellt",
  HANDOVER: "Ware ausgegeben",
  REOPEN: "zur Bearbeitung geöffnet",
  STATUS: "Status geändert",
  CANCEL: "storniert",
  CLOSE: "Rest storniert, abgeschlossen",
};

/** Belegarten des Auftrags-PDFs */
export const DOCUMENT_TYPES = { quote: "Angebot", confirmation: "Auftragsbestätigung", pickup: "Kommissionier- und Abholschein" } as const;
export type DocumentType = keyof typeof DOCUMENT_TYPES;
