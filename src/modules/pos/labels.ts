/**
 * Anzeigetexte der Kasse (auch in Client-Komponenten verwendbar, ohne Serverabhängigkeiten).
 */
export const POS_RECEIPT_STATUS_LABELS = { OPEN: "in Erfassung", COMPLETED: "abgeschlossen", VOIDED: "abgebrochen" } as const;
export const POS_RECEIPT_KIND_LABELS = { SALE: "Verkauf", CASH_IN: "Einlage", CASH_OUT: "Entnahme", CASH_DIFFERENCE: "Kassendifferenz", OPENING_FLOAT: "Anfangsbestand" } as const;
export const POS_LINE_KIND_LABELS = { PRODUCT: "Artikel", ORDER_PAYMENT: "Kundenauftrag", RETURN_REFUND: "Erstattung Retoure" } as const;
export const POS_PAYMENT_LABELS = { CASH: "Bar", CARD: "Karte" } as const;
export const TSE_STATUS_LABELS = { STARTED: "gestartet", PENDING: "Signatur ausstehend", SIGNED: "signiert", FAILED: "TSE ausgefallen" } as const;
export const SHIFT_STATUS_LABELS = { OPEN: "geöffnet", CLOSED: "abgeschlossen (Z-Bon)" } as const;

export type PosReceiptStatus = keyof typeof POS_RECEIPT_STATUS_LABELS;
export type PosReceiptKind = keyof typeof POS_RECEIPT_KIND_LABELS;
export type PosLineKind = keyof typeof POS_LINE_KIND_LABELS;
export type PosPaymentMethod = keyof typeof POS_PAYMENT_LABELS;
export type TseStatus = keyof typeof TSE_STATUS_LABELS;

export const POS_RECEIPT_STATUS_VARIANT: Record<PosReceiptStatus, "neutral" | "accent" | "success" | "warning" | "danger"> = {
  OPEN: "accent",
  COMPLETED: "success",
  VOIDED: "warning",
};
