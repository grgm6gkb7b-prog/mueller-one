/**
 * Anzeigetexte für Kunden- und Lieferantenretouren (ohne Serverabhängigkeiten, auch in
 * Client-Komponenten nutzbar).
 */

export const RETURN_REASONS = ["DEFECT", "WRONG_ITEM", "NOT_NEEDED", "DAMAGED", "OVERSTOCK", "RECALL", "OTHER"] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number];
export const CUSTOMER_RETURN_REASONS = ["DEFECT", "WRONG_ITEM", "NOT_NEEDED", "DAMAGED", "RECALL", "OTHER"] as const satisfies readonly ReturnReason[];

export const RETURN_REASON_LABELS: Record<ReturnReason, string> = {
  DEFECT: "Defekt / Mangel",
  WRONG_ITEM: "Falscher Artikel",
  NOT_NEEDED: "Nicht benötigt / Umtausch",
  DAMAGED: "Beschädigt",
  OVERSTOCK: "Überbestand",
  RECALL: "Rückruf",
  OTHER: "Sonstiges",
};

export const RETURN_CONDITIONS = ["RESALEABLE", "INSPECT", "DAMAGED"] as const;
export type ReturnCondition = (typeof RETURN_CONDITIONS)[number];

export const RETURN_CONDITION_LABELS: Record<ReturnCondition, string> = {
  RESALEABLE: "Einwandfrei, wieder verkaufbar",
  INSPECT: "Zu prüfen (gesperrt)",
  DAMAGED: "Beschädigt",
};

/** Bestandsart, in die zurückgenommene Ware gebucht wird */
export const CONDITION_BUCKET: Record<ReturnCondition, "UNRESTRICTED" | "BLOCKED" | "DAMAGED"> = {
  RESALEABLE: "UNRESTRICTED",
  INSPECT: "BLOCKED",
  DAMAGED: "DAMAGED",
};

export const SUPPLIER_RETURN_BUCKETS = ["UNRESTRICTED", "BLOCKED", "DAMAGED"] as const;
export type SupplierReturnBucket = (typeof SUPPLIER_RETURN_BUCKETS)[number];
export const SUPPLIER_BUCKET_LABELS: Record<SupplierReturnBucket, string> = {
  UNRESTRICTED: "frei verfügbar",
  BLOCKED: "gesperrt",
  DAMAGED: "beschädigt",
};

export const CUSTOMER_RETURN_STATUSES = ["DRAFT", "POSTED", "CANCELLED"] as const;
export type CustomerReturnStatus = (typeof CUSTOMER_RETURN_STATUSES)[number];
export const CUSTOMER_RETURN_STATUS_LABELS: Record<CustomerReturnStatus, string> = {
  DRAFT: "In Erfassung",
  POSTED: "Gebucht",
  CANCELLED: "Verworfen",
};

export const SUPPLIER_RETURN_STATUSES = ["DRAFT", "SHIPPED", "CREDITED", "CANCELLED"] as const;
export type SupplierReturnStatus = (typeof SUPPLIER_RETURN_STATUSES)[number];
export const SUPPLIER_RETURN_STATUS_LABELS: Record<SupplierReturnStatus, string> = {
  DRAFT: "In Erfassung",
  SHIPPED: "Versendet, Gutschrift offen",
  CREDITED: "Gutschrift erhalten",
  CANCELLED: "Verworfen",
};

export const RETURN_STATUS_VARIANT: Record<CustomerReturnStatus | SupplierReturnStatus, "neutral" | "accent" | "success" | "warning" | "outline"> = {
  DRAFT: "neutral",
  POSTED: "success",
  SHIPPED: "warning",
  CREDITED: "success",
  CANCELLED: "outline",
};

/** Vorschlag der Bestandsart, aus der an den Lieferanten zurückgesendet wird */
export function suggestedBucket(reason: ReturnReason): SupplierReturnBucket {
  return reason === "DEFECT" || reason === "DAMAGED" ? "DAMAGED" : reason === "RECALL" ? "BLOCKED" : "UNRESTRICTED";
}

export const RETURN_ACTION_LABELS: Record<string, string> = {
  CREATE: "Angelegt",
  UPDATE: "Kopfdaten geändert",
  ITEM_ADD: "Position hinzugefügt",
  ITEM_UPDATE: "Position geändert",
  ITEM_REMOVE: "Position entfernt",
  POST: "Gebucht",
  SHIP: "Versendet und ausgebucht",
  CREDIT: "Gutschrift erfasst",
  CANCEL: "Verworfen",
};
