/**
 * Anzeigetexte des Einkaufs (ohne Serverabhängigkeiten, auch in Client-Komponenten nutzbar).
 */
import type { PurchaseOrderStatus, SupplierInvoiceStatus } from "./schema";

export const ORDER_STATUS_LABELS: Record<PurchaseOrderStatus, string> = {
  DRAFT: "Entwurf",
  PENDING_APPROVAL: "Wartet auf Freigabe",
  APPROVED: "Freigegeben, nicht übermittelt",
  ORDERED: "Bestellt",
  PARTIALLY_RECEIVED: "Teilweise geliefert",
  RECEIVED: "Vollständig geliefert",
  CLOSED: "Abgeschlossen (Rest storniert)",
  CANCELLED: "Storniert",
};

export const ORDER_STATUS_VARIANT: Record<PurchaseOrderStatus, "neutral" | "accent" | "success" | "warning" | "danger" | "outline"> = {
  DRAFT: "neutral",
  PENDING_APPROVAL: "warning",
  APPROVED: "accent",
  ORDERED: "accent",
  PARTIALLY_RECEIVED: "warning",
  RECEIVED: "success",
  CLOSED: "outline",
  CANCELLED: "outline",
};

/** Filter der Bestellübersicht */
export const ORDER_FILTERS = [
  { key: "OPEN", label: "Offen" },
  { key: "DRAFT", label: "Entwürfe" },
  { key: "PENDING_APPROVAL", label: "Zur Freigabe" },
  { key: "TO_SEND", label: "Zu übermitteln" },
  { key: "IN_DELIVERY", label: "In Lieferung" },
  { key: "OVERDUE", label: "Überfällig" },
  { key: "DONE", label: "Erledigt" },
  { key: "ALL", label: "Alle" },
] as const;

/** Bestellungen, deren offene Menge als Zulauf zählt (freigegeben oder übermittelt, noch nicht vollständig geliefert) */
export const INCOMING_STATUSES = ["APPROVED", "ORDERED", "PARTIALLY_RECEIVED"] as const;
/** Bestellungen, gegen die ein Wareneingang erfasst werden kann */
export const RECEIVABLE_STATUSES = ["ORDERED", "PARTIALLY_RECEIVED"] as const;
/** Geplante Bestellungen (noch nicht freigegeben) */
export const PLANNED_STATUSES = ["DRAFT", "PENDING_APPROVAL"] as const;

export const ORDER_SOURCE_LABELS: Record<string, string> = { MANUAL: "manuell", SUGGESTION: "aus Bestellvorschlag", CUSTOMER_ORDER: "Kundenbestellung" };

export const SUPPLIER_FIELD_LABELS: Record<string, string> = {
  supplierNumber: "Lieferantennummer",
  name: "Name",
  contactPerson: "Ansprechpartner",
  email: "E-Mail",
  orderEmail: "E-Mail für Bestellungen",
  phone: "Telefon",
  street: "Straße",
  postalCode: "PLZ",
  city: "Ort",
  country: "Land",
  gln: "GLN",
  customerNumber: "Unsere Kundennummer",
  minOrderValue: "Mindestbestellwert",
  freeFreightFrom: "Frachtfrei ab",
  leadTimeDays: "Lieferzeit (Tage)",
  paymentTerms: "Zahlungsbedingungen",
  note: "Notiz",
  isActive: "Aktiv",
};

export const INVOICE_STATUS_LABELS: Record<SupplierInvoiceStatus, string> = {
  DRAFT: "In Erfassung",
  PENDING_APPROVAL: "Abweichung, wartet auf Freigabe",
  APPROVED: "Zur Zahlung freigegeben",
  DISPUTED: "Beanstandet",
  CANCELLED: "Storniert",
};

export const INVOICE_STATUS_VARIANT: Record<SupplierInvoiceStatus, "neutral" | "accent" | "success" | "warning" | "danger" | "outline"> = {
  DRAFT: "neutral",
  PENDING_APPROVAL: "warning",
  APPROVED: "success",
  DISPUTED: "danger",
  CANCELLED: "outline",
};

/** Filter der Rechnungsübersicht */
export const INVOICE_FILTERS = [
  { key: "OPEN", label: "Offen" },
  { key: "DRAFT", label: "In Erfassung" },
  { key: "PENDING_APPROVAL", label: "Zur Freigabe" },
  { key: "DISPUTED", label: "Beanstandet" },
  { key: "APPROVED", label: "Freigegeben" },
  { key: "CANCELLED", label: "Storniert" },
  { key: "ALL", label: "Alle" },
] as const;
