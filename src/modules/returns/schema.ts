import { z } from "zod";
import { checkQuantity, normalizeQuantityInput } from "@/modules/inventory/quantity";
import { CUSTOMER_RETURN_REASONS, RETURN_CONDITIONS, RETURN_REASONS, SUPPLIER_RETURN_BUCKETS } from "./labels";

/**
 * Validierung der Eingaben für Kunden- und Lieferantenretouren (Oberfläche und REST-API).
 * Mengen als Dezimalstring in Basiseinheit ("1.5" oder "1,5"); Kundenerstattung brutto,
 * Lieferantengutschrift netto, jeweils je Basiseinheit.
 */

const text = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v ?? null), z.string().max(max, `Maximal ${max} Zeichen erlaubt.`).nullable());
const requiredText = (max: number, message: string) => z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string({ error: message }).min(1, message).max(max, `Maximal ${max} Zeichen erlaubt.`));
const optionalUuid = z.preprocess((v) => (v === "" || v === undefined ? null : v), z.uuid().nullable());
const positiveQuantity = z.preprocess(
  (v) => normalizeQuantityInput(v) ?? v,
  z.string({ error: "Bitte eine Menge angeben." }).superRefine((v, ctx) => {
    const r = checkQuantity(v);
    if (!r.ok) ctx.addIssue({ code: "custom", message: r.message });
  }),
);
const money = (decimals: number) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.trim().replace(",", ".") : typeof v === "number" ? String(v) : v),
    z.string({ error: "Bitte einen Betrag angeben." }).regex(new RegExp(`^\\d{1,10}(\\.\\d{1,${decimals}})?$`), `Bitte einen Betrag ≥ 0 mit höchstens ${decimals} Nachkommastellen angeben.`),
  );
const optionalPrice = z.preprocess((v) => (v === "" || v === undefined ? null : v), money(4).nullable()).default(null);

// ─── Kundenretouren ──────────────────────────────────────────
export const customerReturnCreateSchema = z.object({
  /** Markt; ohne Angabe der Markt des Auftrags bzw. der erste aktive Markt */
  storeId: optionalUuid.default(null),
  customerId: optionalUuid.default(null),
  /** Kundenauftrag, aus dem die Ware stammt (übernimmt Kunde und Markt) */
  customerOrderId: optionalUuid.default(null),
  /** Name für Laufkundschaft ohne Kundenstamm */
  customerName: text(150),
  note: text(1000),
});

export const customerReturnUpdateSchema = z.object({
  customerName: text(150),
  note: text(1000),
  version: z.int().min(1),
});

export const customerReturnItemCreateSchema = z
  .object({
    /** Auftragsposition (bei Retoure zu einem Kundenauftrag); legt den Artikel fest */
    customerOrderItemId: optionalUuid.default(null),
    productId: optionalUuid.default(null),
    quantity: positiveQuantity,
    /** Erstattung brutto je Basiseinheit; ohne Angabe Preis aus dem Auftrag bzw. aktueller Verkaufspreis */
    unitPrice: optionalPrice,
    reason: z.enum(CUSTOMER_RETURN_REASONS, { error: "Bitte einen Rückgabegrund wählen." }),
    condition: z.enum(RETURN_CONDITIONS, { error: "Bitte den Zustand der Ware wählen." }),
    /** Lagerplatz für die Einbuchung; ohne Angabe der Standardlagerplatz des Artikels bzw. der erste Lagerplatz des Marktes */
    locationId: optionalUuid.default(null),
    note: text(300),
  })
  .refine((v) => v.customerOrderItemId || v.productId, { message: "Bitte einen Artikel wählen.", path: ["productId"] });

export const customerReturnItemUpdateSchema = z.object({
  quantity: positiveQuantity,
  unitPrice: money(4),
  reason: z.enum(CUSTOMER_RETURN_REASONS, { error: "Bitte einen Rückgabegrund wählen." }),
  condition: z.enum(RETURN_CONDITIONS, { error: "Bitte den Zustand der Ware wählen." }),
  locationId: z.uuid("Bitte einen Lagerplatz wählen."),
  note: text(300),
});

// ─── Lieferantenretouren ─────────────────────────────────────
export const supplierReturnCreateSchema = z.object({
  supplierId: optionalUuid.default(null),
  /** Wareneingang, aus dem die Ware stammt (übernimmt den Lieferanten) */
  goodsReceiptId: optionalUuid.default(null),
  rmaNumber: text(60),
  note: text(1000),
}).refine((v) => v.supplierId || v.goodsReceiptId, { message: "Bitte einen Lieferanten wählen.", path: ["supplierId"] });

export const supplierReturnUpdateSchema = z.object({
  rmaNumber: text(60),
  note: text(1000),
  version: z.int().min(1),
});

export const supplierReturnItemCreateSchema = z
  .object({
    goodsReceiptItemId: optionalUuid.default(null),
    productId: optionalUuid.default(null),
    quantity: positiveQuantity,
    /** Gutschrift netto je Basiseinheit; ohne Angabe Preis aus der Bestellung bzw. Einkaufspreis des Lieferanten */
    unitPrice: optionalPrice,
    reason: z.enum(RETURN_REASONS, { error: "Bitte einen Rücksendegrund wählen." }),
    /** Lagerplatz, von dem die Ware abgeht; ohne Angabe der Platz des Wareneingangs bzw. der Platz mit dem meisten Bestand */
    locationId: optionalUuid.default(null),
    /** Bestandsart, aus der ausgebucht wird; ohne Angabe nach Grund (defekt/beschädigt → beschädigt) */
    bucket: z.preprocess((v) => (v === "" || v === undefined ? null : v), z.enum(SUPPLIER_RETURN_BUCKETS).nullable()).default(null),
    note: text(300),
  })
  .refine((v) => v.goodsReceiptItemId || v.productId, { message: "Bitte einen Artikel wählen.", path: ["productId"] });

export const supplierReturnItemUpdateSchema = z.object({
  quantity: positiveQuantity,
  unitPrice: money(4),
  reason: z.enum(RETURN_REASONS, { error: "Bitte einen Rücksendegrund wählen." }),
  locationId: z.uuid("Bitte einen Lagerplatz wählen."),
  bucket: z.enum(SUPPLIER_RETURN_BUCKETS, { error: "Bitte eine Bestandsart wählen." }),
  note: text(300),
});

export const supplierCreditSchema = z.object({
  creditNoteNumber: requiredText(60, "Bitte die Gutschriftsnummer angeben."),
  creditedAmount: money(2),
});

export const returnCancelSchema = z.object({ reason: requiredText(200, "Bitte einen Grund angeben.") });

export const returnListQuerySchema = z.object({
  status: z.string().max(20).optional().catch(undefined),
  q: z.preprocess((v) => (typeof v === "string" ? v.trim() || undefined : v), z.string().max(100).optional()),
});
