import { z } from "zod";
import { checkQuantity, normalizeQuantityInput } from "@/modules/inventory/quantity";
import { idempotencyKeySchema } from "@/modules/inventory/schema";

/**
 * Validierung der Eingaben für Kunden, Angebote und Kundenaufträge (Oberfläche und REST-API).
 * Mengen als Dezimalstring in Basiseinheit ("1.5" oder "1,5"), Preise brutto in Euro.
 */

const text = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v ?? null), z.string().max(max, `Maximal ${max} Zeichen erlaubt.`).nullable());
const requiredText = (max: number, message: string) => z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string({ error: message }).min(1, message).max(max, `Maximal ${max} Zeichen erlaubt.`));
const optionalDate = z.preprocess((v) => (v === "" || v === undefined ? null : v), z.iso.date({ error: "Bitte ein gültiges Datum angeben." }).nullable());
const email = z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v ?? null), z.email("Bitte eine gültige E-Mail-Adresse angeben.").max(200).nullable());

const positiveQuantity = z.preprocess(
  (v) => normalizeQuantityInput(v) ?? v,
  z.string({ error: "Bitte eine Menge angeben." }).superRefine((v, ctx) => {
    const r = checkQuantity(v);
    if (!r.ok) ctx.addIssue({ code: "custom", message: r.message });
  }),
);
const money = z.preprocess(
  (v) => (typeof v === "string" ? v.trim().replace(",", ".") : typeof v === "number" ? String(v) : v),
  z.string({ error: "Bitte einen Preis angeben." }).regex(/^\d{1,10}(\.\d{1,4})?$/, "Bitte einen Preis ≥ 0 mit höchstens 4 Nachkommastellen angeben."),
);
const percent = z.preprocess(
  (v) => (v === "" || v === undefined || v === null ? "0" : typeof v === "string" ? v.trim().replace(",", ".") : typeof v === "number" ? String(v) : v),
  z.string().regex(/^\d{1,3}(\.\d{1,2})?$/, "Bitte einen Rabatt zwischen 0 und 100 % mit höchstens 2 Nachkommastellen angeben.").refine((v) => Number(v) <= 100, "Der Rabatt darf höchstens 100 % betragen."),
);
const optionalUuid = z.preprocess((v) => (v === "" || v === undefined ? null : v), z.uuid().nullable());

// ─── Kunden ──────────────────────────────────────────────────
export const CUSTOMER_TYPES = ["PRIVATE", "BUSINESS"] as const;

export const customerFieldsSchema = z.object({
  type: z.enum(CUSTOMER_TYPES, { error: "Bitte eine Kundenart wählen." }).default("PRIVATE"),
  name: requiredText(150, "Bitte einen Namen angeben."),
  contactPerson: text(100),
  email,
  phone: text(50),
  street: text(150),
  postalCode: text(20),
  city: text(100),
  country: z.preprocess((v) => (typeof v === "string" ? v.trim().toUpperCase() || "DE" : v ?? "DE"), z.string().regex(/^[A-Z]{2}$/, "Bitte einen Ländercode mit 2 Buchstaben angeben (z. B. DE).")),
  vatId: z.preprocess((v) => (typeof v === "string" ? v.replace(/\s/g, "").toUpperCase() || null : v ?? null), z.string().regex(/^[A-Z]{2}[A-Z0-9]{2,13}$/, "Bitte eine gültige USt-IdNr. angeben (z. B. DE123456789).").nullable()),
  note: text(1000),
  isActive: z.boolean().default(true),
});
export type CustomerFields = z.infer<typeof customerFieldsSchema>;
export const customerUpdateSchema = customerFieldsSchema.extend({ version: z.int().min(1) });

export const customerListQuerySchema = z.object({
  q: z.preprocess((v) => (typeof v === "string" ? v.trim() || undefined : v), z.string().max(100).optional()),
  status: z.enum(["ACTIVE", "INACTIVE", "ALL"]).default("ACTIVE"),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

// ─── Angebote und Aufträge ───────────────────────────────────
export const CUSTOMER_ORDER_STATUSES = ["QUOTE", "DRAFT", "CONFIRMED", "READY", "PARTIALLY_DELIVERED", "COMPLETED", "CLOSED", "CANCELLED"] as const;
export type CustomerOrderStatus = (typeof CUSTOMER_ORDER_STATUSES)[number];
export const FULFILLMENT_TYPES = ["PICKUP", "DELIVERY"] as const;

const headerFields = {
  fulfillment: z.enum(FULFILLMENT_TYPES, { error: "Bitte Abholung oder Lieferung wählen." }).default("PICKUP"),
  requestedDate: optionalDate,
  quoteValidUntil: optionalDate,
  deliveryAddress: text(500),
  customerReference: text(100),
  note: text(1000),
  internalNote: text(1000),
};

export const salesOrderCreateSchema = z.object({
  /** QUOTE = Angebot, ORDER = Auftrag (in Erfassung) */
  kind: z.enum(["QUOTE", "ORDER"]).default("ORDER"),
  customerId: z.uuid("Bitte einen Kunden wählen."),
  /** Markt; ohne Angabe der erste aktive Markt */
  storeId: optionalUuid.default(null),
  ...headerFields,
});
export const salesOrderUpdateSchema = z.object({ customerId: z.uuid("Bitte einen Kunden wählen."), ...headerFields, version: z.int().min(1) });

export const salesItemCreateSchema = z.object({
  productId: z.uuid("Bitte einen Artikel wählen."),
  quantity: positiveQuantity,
  /** Bruttopreis je Basiseinheit; ohne Angabe der aktuelle Verkaufspreis */
  unitPrice: z.preprocess((v) => (v === "" || v === undefined ? null : v), money.nullable()).default(null),
  discountPercent: percent,
  note: text(300),
});
export const salesItemUpdateSchema = z.object({
  quantity: positiveQuantity,
  unitPrice: money,
  discountPercent: percent,
  note: text(300),
});

export const salesListQuerySchema = z.object({
  status: z.enum(["OPEN", "QUOTE", "DRAFT", "TO_PROCURE", "READY", "OVERDUE", "DONE", "ALL"]).default("OPEN"),
  customerId: z.preprocess((v) => (v === "" ? undefined : v), z.uuid().optional()),
  q: z.preprocess((v) => (typeof v === "string" ? v.trim() || undefined : v), z.string().max(100).optional()),
});

export const salesCloseSchema = z.object({ reason: requiredText(200, "Bitte einen Grund angeben.") });

export const salesHandoverSchema = z.object({
  idempotencyKey: idempotencyKeySchema,
  lines: z
    .array(z.object({ itemId: z.uuid(), quantity: positiveQuantity }))
    .min(1, "Bitte mindestens eine Menge eintragen.")
    .max(500)
    .refine((l) => new Set(l.map((x) => x.itemId)).size === l.length, "Jede Position nur einmal angeben."),
  note: text(300),
});

export const salesProcureSchema = z.object({
  /** Nur diese Positionen bestellen; leer = alle Positionen mit Fehlmenge */
  itemIds: z.array(z.uuid()).max(500).default([]),
});
