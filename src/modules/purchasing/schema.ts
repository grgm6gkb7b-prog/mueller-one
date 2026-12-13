import { z } from "zod";
import { decimalString } from "@/modules/products/schema";
import { checkQuantity, normalizeQuantityInput } from "@/modules/inventory/quantity";

/**
 * Validierung der Eingaben im Einkauf (Oberfläche und REST-API). Mengen werden als Dezimalstring
 * übertragen ("1.5" oder "1,5"), Beträge netto in Euro mit Punkt oder Komma.
 */

const text = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v ?? null), z.string().max(max, `Maximal ${max} Zeichen erlaubt.`).nullable());
const requiredText = (max: number, message: string) => z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string({ error: message }).min(1, message).max(max, `Maximal ${max} Zeichen erlaubt.`));
const optionalDate = z.preprocess((v) => (v === "" || v === undefined ? null : v), z.iso.date({ error: "Bitte ein gültiges Datum angeben." }).nullable());
const optionalInt = (min: number, max: number) =>
  z.preprocess(
    (v) => (v === "" || v === undefined || v === null ? null : typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v.trim()) : v),
    z.number({ error: "Bitte eine ganze Zahl eingeben." }).int("Bitte eine ganze Zahl eingeben.").min(min, `Mindestens ${min}.`).max(max, `Höchstens ${max}.`).nullable(),
  );
const money = () => decimalString({ scale: 4, min: 0 });
const email = z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v ?? null), z.email("Bitte eine gültige E-Mail-Adresse angeben.").max(200).nullable());

/** Positive Menge, höchstens 3 Nachkommastellen (Prüfung je Einheit zusätzlich im Service) */
const positiveQuantity = z.preprocess(
  (v) => normalizeQuantityInput(v) ?? v,
  z.string({ error: "Bitte eine Menge angeben." }).superRefine((v, ctx) => {
    const r = checkQuantity(v);
    if (!r.ok) ctx.addIssue({ code: "custom", message: r.message });
  }),
);
const requiredMoney = z.preprocess(
  (v) => (typeof v === "string" ? v.trim().replace(",", ".") : typeof v === "number" ? String(v) : v),
  z.string({ error: "Bitte einen Preis angeben." }).regex(/^\d{1,10}(\.\d{1,4})?$/, "Bitte einen Preis ≥ 0 mit höchstens 4 Nachkommastellen angeben."),
);

// ─── Lieferanten ─────────────────────────────────────────────
export const supplierFieldsSchema = z.object({
  supplierNumber: requiredText(30, "Bitte eine Lieferantennummer angeben.").pipe(z.string().regex(/^[A-Za-z0-9._\-/]+$/, "Nur Buchstaben, Ziffern und . _ - / erlaubt.")),
  name: requiredText(150, "Bitte einen Namen angeben."),
  contactPerson: text(100),
  email,
  orderEmail: email,
  phone: text(50),
  street: text(150),
  postalCode: text(20),
  city: text(100),
  country: z.preprocess((v) => (typeof v === "string" ? v.trim().toUpperCase() || "DE" : v ?? "DE"), z.string().regex(/^[A-Z]{2}$/, "Bitte einen Ländercode mit 2 Buchstaben angeben (z. B. DE).")),
  gln: z.preprocess((v) => (typeof v === "string" ? v.replace(/\s/g, "") || null : v ?? null), z.string().regex(/^\d{13}$/, "Die GLN hat 13 Ziffern.").nullable()),
  customerNumber: text(50),
  minOrderValue: money(),
  freeFreightFrom: money(),
  leadTimeDays: optionalInt(0, 365),
  paymentTerms: text(200),
  note: text(1000),
  isActive: z.boolean().default(true),
});
export type SupplierFields = z.infer<typeof supplierFieldsSchema>;
export const supplierUpdateSchema = supplierFieldsSchema.extend({ version: z.int().min(1) });

export const supplierListQuerySchema = z.object({
  q: z.preprocess((v) => (typeof v === "string" ? v.trim() || undefined : v), z.string().max(100).optional()),
  status: z.enum(["ACTIVE", "INACTIVE", "ALL"]).default("ACTIVE"),
});

// ─── Einstellungen ───────────────────────────────────────────
export const purchasingSettingsSchema = z.object({
  approvalThreshold: z.preprocess(
    (v) => normalizeQuantityInput(v) ?? v,
    z.string({ error: "Bitte einen Betrag angeben." }).regex(/^\d{1,10}(\.\d{1,2})?$/, "Bitte einen Betrag ≥ 0 mit höchstens 2 Nachkommastellen angeben."),
  ),
  demandWindowDays: z.preprocess((v) => (typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v.trim()) : v), z.number({ error: "Bitte eine Anzahl Tage angeben." }).int().min(7, "Mindestens 7 Tage.").max(730, "Höchstens 730 Tage.")),
  /** Rechnungsprüfung; ohne Angabe bleibt der bisherige Wert */
  invoicePriceTolerancePercent: z.preprocess(
    (v) => (v === "" || v === undefined || v === null ? undefined : normalizeQuantityInput(v) ?? v),
    z.string().regex(/^\d{1,2}(\.\d{1,2})?$/, "Bitte einen Prozentsatz von 0 bis 99,99 angeben.").optional(),
  ),
  invoicePriceToleranceAmount: z.preprocess(
    (v) => (v === "" || v === undefined || v === null ? undefined : normalizeQuantityInput(v) ?? v),
    z.string().regex(/^\d{1,8}(\.\d{1,2})?$/, "Bitte einen Betrag ≥ 0 mit höchstens 2 Nachkommastellen angeben.").optional(),
  ),
});

// ─── Bestellungen ────────────────────────────────────────────
export const PURCHASE_ORDER_STATUSES = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "ORDERED", "PARTIALLY_RECEIVED", "RECEIVED", "CLOSED", "CANCELLED"] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

export const orderCreateSchema = z.object({
  supplierId: z.uuid("Bitte einen Lieferanten wählen."),
  deliveryLocationId: z.uuid("Bitte einen Lieferort wählen."),
  expectedDeliveryDate: optionalDate,
  note: text(1000),
});
export const orderUpdateSchema = orderCreateSchema.omit({ supplierId: true }).extend({ version: z.int().min(1) });

export const orderItemCreateSchema = z.object({
  productId: z.uuid("Bitte einen Artikel wählen."),
  /** Menge in Bestelleinheit; ohne Angabe der Einheit gilt die Einkaufseinheit des Artikels */
  orderQuantity: positiveQuantity,
  orderUnitId: z.preprocess((v) => (v === "" || v === undefined ? null : v), z.uuid().nullable()).default(null),
  /** Netto-EK je Basiseinheit; ohne Angabe aus den Konditionen des Lieferanten */
  unitPrice: z.preprocess((v) => (v === "" || v === undefined ? null : v), requiredMoney.nullable()).default(null),
  note: text(300),
});
export const orderItemUpdateSchema = z.object({
  orderQuantity: positiveQuantity,
  orderUnitId: z.uuid("Bitte eine Bestelleinheit wählen."),
  unitPrice: requiredMoney,
  note: text(300),
});

export const orderListQuerySchema = z.object({
  status: z.enum(["OPEN", "DRAFT", "PENDING_APPROVAL", "TO_SEND", "IN_DELIVERY", "OVERDUE", "DONE", "ALL"]).default("OPEN"),
  supplierId: z.preprocess((v) => (v === "" ? undefined : v), z.uuid().optional()),
  q: z.preprocess((v) => (typeof v === "string" ? v.trim() || undefined : v), z.string().max(100).optional()),
});
export type OrderListQuery = z.infer<typeof orderListQuerySchema>;

export const orderDecisionSchema = z
  .object({
    decision: z.enum(["APPROVE", "REJECT"]),
    comment: text(500),
  })
  .superRefine((v, ctx) => {
    if (v.decision === "REJECT" && !v.comment) ctx.addIssue({ code: "custom", path: ["comment"], message: "Bitte eine Begründung für die Ablehnung angeben." });
  });

export const orderConfirmSchema = z.object({
  confirmationNumber: requiredText(60, "Bitte die Nummer der Auftragsbestätigung angeben."),
  confirmedDeliveryDate: optionalDate,
});
export const orderCloseSchema = z.object({ reason: requiredText(200, "Bitte einen Grund angeben.") });

// ─── Bestellvorschlag ────────────────────────────────────────
export const suggestionQuerySchema = z.object({
  supplierId: z.preprocess((v) => (v === "" ? undefined : v), z.uuid().optional()),
});

export const suggestionAcceptSchema = z.object({
  lines: z
    .array(z.object({ productId: z.uuid(), supplierId: z.uuid(), quantity: positiveQuantity }))
    .min(1, "Bitte mindestens eine Position auswählen.")
    .max(500, "Höchstens 500 Positionen auf einmal."),
  deliveryLocationId: z.preprocess((v) => (v === "" || v === undefined ? null : v), z.uuid().nullable()).default(null),
});

// ─── Rechnungsprüfung ────────────────────────────────────────
export const SUPPLIER_INVOICE_STATUSES = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "DISPUTED", "CANCELLED"] as const;
export type SupplierInvoiceStatus = (typeof SUPPLIER_INVOICE_STATUSES)[number];

const requiredDate = (message: string) => z.preprocess((v) => (v === "" ? undefined : v), z.iso.date({ error: message }));
/** Betrag in Euro, höchstens 2 Nachkommastellen; leer = nicht angegeben */
const optionalAmount = z.preprocess(
  (v) => (v === "" || v === undefined || v === null ? null : normalizeQuantityInput(v) ?? v),
  z.string().regex(/^\d{1,10}(\.\d{1,2})?$/, "Bitte einen Betrag ≥ 0 mit höchstens 2 Nachkommastellen angeben.").nullable(),
);

const invoiceHeader = {
  supplierInvoiceNumber: requiredText(60, "Bitte die Rechnungsnummer des Lieferanten angeben."),
  invoiceDate: requiredDate("Bitte das Rechnungsdatum angeben."),
  dueDate: optionalDate,
  printedGrossTotal: optionalAmount,
  surchargeNet: optionalAmount,
  note: text(1000),
};
export const invoiceCreateSchema = z.object({ purchaseOrderId: z.uuid("Bitte eine Bestellung wählen."), ...invoiceHeader });
export const invoiceUpdateSchema = z.object({ ...invoiceHeader, version: z.int().min(1) });

export const invoiceItemCreateSchema = z.object({
  productId: z.uuid("Bitte einen Artikel wählen."),
  quantity: positiveQuantity,
  unitPrice: requiredMoney,
  note: text(300),
});
export const invoiceItemUpdateSchema = z.object({ quantity: positiveQuantity, unitPrice: requiredMoney, note: text(300) });

export const invoiceDecisionSchema = z
  .object({ decision: z.enum(["APPROVE", "DISPUTE"]), comment: text(500) })
  .superRefine((v, ctx) => {
    if (!v.comment) ctx.addIssue({ code: "custom", path: ["comment"], message: v.decision === "APPROVE" ? "Bitte begründen, warum die Abweichung in Ordnung ist." : "Bitte angeben, was beim Lieferanten beanstandet wird." });
  });
export const invoiceCancelSchema = z.object({ reason: requiredText(200, "Bitte einen Grund angeben.") });

export const invoiceListQuerySchema = z.object({
  status: z.enum(["OPEN", "DRAFT", "PENDING_APPROVAL", "DISPUTED", "APPROVED", "CANCELLED", "ALL"]).default("OPEN"),
  supplierId: z.preprocess((v) => (v === "" ? undefined : v), z.uuid().optional()),
  q: z.preprocess((v) => (typeof v === "string" ? v.trim() || undefined : v), z.string().max(100).optional()),
});

// ─── Konditionen (B-SUP-03) ──────────────────────────────────
const zeroOrQuantity = z.preprocess(
  (v) => (v === "" || v === undefined || v === null ? "0" : normalizeQuantityInput(v) ?? v),
  z.string().regex(/^\d{1,11}(\.\d{1,3})?$/, "Bitte eine Menge ≥ 0 mit höchstens 3 Nachkommastellen angeben."),
);
const requiredPercent = z.preprocess(
  (v) => (typeof v === "string" ? v.trim().replace(",", ".") : typeof v === "number" ? String(v) : v),
  z.string({ error: "Bitte einen Prozentsatz angeben." }).regex(/^\d{1,3}(\.\d{1,2})?$/, "Bitte einen Prozentsatz mit höchstens 2 Nachkommastellen angeben.")
    .refine((v) => Number(v) > 0 && Number(v) <= 100, "Bitte einen Prozentsatz über 0 und höchstens 100 angeben."),
);
const requiredAmount = z.preprocess(
  (v) => (typeof v === "string" ? v.trim().replace(/\./g, (m, i, all: string) => (all.includes(",") ? "" : m)).replace(",", ".") : typeof v === "number" ? String(v) : v),
  z.string({ error: "Bitte einen Betrag angeben." }).regex(/^\d{1,12}(\.\d{1,2})?$/, "Bitte einen Betrag ≥ 0 mit höchstens 2 Nachkommastellen angeben."),
);
const validity = (v: { validFrom: unknown; validTo: unknown }, ctx: z.RefinementCtx) => {
  if (typeof v.validFrom === "string" && typeof v.validTo === "string" && v.validTo < v.validFrom) ctx.addIssue({ code: "custom", message: "Das Ende liegt vor dem Beginn.", path: ["validTo"] });
};
export const tierConditionSchema = z
  .object({
    kind: z.literal("TIER_PRICE"),
    productId: z.uuid({ error: "Bitte einen Artikel wählen." }),
    minQuantity: zeroOrQuantity,
    netPrice: requiredMoney,
    validFrom: optionalDate,
    validTo: optionalDate,
    note: text(300),
  })
  .superRefine(validity);
export const bonusConditionSchema = z
  .object({
    kind: z.literal("BONUS"),
    thresholdAmount: requiredAmount,
    percent: requiredPercent,
    validFrom: requiredDate("Bitte den Beginn des Bonuszeitraums angeben."),
    validTo: requiredDate("Bitte das Ende des Bonuszeitraums angeben."),
    note: text(300),
  })
  .superRefine(validity);
export const conditionCreateSchema = z.discriminatedUnion("kind", [tierConditionSchema, bonusConditionSchema], { error: "Bitte die Art der Kondition wählen." });
export const conditionEndSchema = z.object({ reason: requiredText(200, "Bitte einen Grund angeben.") });
