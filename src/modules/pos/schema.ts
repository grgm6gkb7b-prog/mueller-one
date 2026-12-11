import { z } from "zod";
import { checkQuantity, normalizeQuantityInput } from "@/modules/inventory/quantity";

/**
 * Validierung der Kasseneingaben (Oberfläche und REST-API). Beträge in Euro mit Komma oder Punkt.
 */

const text = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v ?? null), z.string().max(max, `Maximal ${max} Zeichen erlaubt.`).nullable());
const requiredText = (max: number, message: string) => z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string({ error: message }).min(1, message).max(max, `Maximal ${max} Zeichen erlaubt.`));
const optionalUuid = z.preprocess((v) => (v === "" || v === undefined ? null : v), z.uuid().nullable());
const normMoney = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s|€/g, "").replace(",", ".") : typeof v === "number" ? String(v) : v);
/** Betrag ≥ 0 mit höchstens zwei Nachkommastellen */
const money = z.preprocess(normMoney, z.string({ error: "Bitte einen Betrag angeben." }).regex(/^\d{1,9}(\.\d{1,2})?$/, "Bitte einen Betrag ≥ 0 mit höchstens zwei Nachkommastellen angeben."));
/** Betrag mit Vorzeichen (Auszahlungen negativ) */
const signedMoney = z.preprocess(normMoney, z.string({ error: "Bitte einen Betrag angeben." }).regex(/^-?\d{1,9}(\.\d{1,2})?$/, "Bitte einen Betrag mit höchstens zwei Nachkommastellen angeben."));
const positiveMoney = money.refine((v) => Number(v) > 0, "Bitte einen Betrag größer 0 angeben.");
const quantity = z.preprocess(
  (v) => normalizeQuantityInput(v) ?? v,
  z.string({ error: "Bitte eine Menge angeben." }).superRefine((v, ctx) => {
    const r = checkQuantity(v);
    if (!r.ok) ctx.addIssue({ code: "custom", message: r.message });
  }),
);
const percent = z.preprocess(normMoney, z.string().regex(/^\d{1,3}(\.\d{1,2})?$/, "Bitte einen Rabatt zwischen 0 und 100 % angeben.").refine((v) => Number(v) <= 100, "Höchstens 100 %."));

export const registerCreateSchema = z.object({
  storeId: z.uuid({ error: "Bitte einen Markt wählen." }),
  code: z.preprocess((v) => (typeof v === "string" ? v.trim().toUpperCase() : v), z.string({ error: "Bitte eine Kassennummer angeben." }).regex(/^[A-Z0-9-]{1,10}$/, "Kassennummer: 1–10 Zeichen, Buchstaben, Ziffern oder Bindestrich.")),
  name: requiredText(100, "Bitte einen Namen angeben."),
  locationId: optionalUuid.default(null),
});

export const registerUpdateSchema = z.object({
  name: requiredText(100, "Bitte einen Namen angeben."),
  locationId: optionalUuid.default(null),
  isActive: z.boolean(),
});

export const shiftOpenSchema = z.object({ openingFloat: money });

export const shiftCloseSchema = z.object({ countedCash: money, note: text(500) });

export const cashMovementSchema = z.object({
  kind: z.enum(["CASH_IN", "CASH_OUT"], { error: "Bitte Einlage oder Entnahme wählen." }),
  amount: positiveMoney,
  reason: requiredText(200, "Bitte einen Grund angeben (z. B. Bankeinzahlung)."),
});

/** Etwas auf den Bon legen: Artikel (Barcode/Artikelnummer), Kundenauftrag oder Kundenretoure */
export const addToReceiptSchema = z
  .object({
    code: text(64),
    quantity: quantity.default("1"),
    orderNumber: text(40),
    returnNumber: text(40),
  })
  .refine((v) => [v.code, v.orderNumber, v.returnNumber].filter(Boolean).length === 1, { message: "Bitte einen Artikel scannen oder eine Auftrags- bzw. Retourennummer angeben.", path: ["code"] });

export const lineUpdateSchema = z.object({ quantity, discountPercent: percent.default("0") });

export const completeSchema = z.object({
  payments: z
    .array(z.object({ method: z.enum(["CASH", "CARD"], { error: "Bitte eine Zahlart wählen." }), amount: signedMoney, tendered: z.preprocess((v) => (v === "" || v === undefined ? null : v), money.nullable()).default(null) }))
    .max(4)
    .default([]),
});

export const voidSchema = z.object({ reason: requiredText(200, "Bitte einen Grund für den Abbruch angeben.") });

export const receiptListQuerySchema = z.object({
  registerId: optionalUuid.default(null),
  shiftId: optionalUuid.default(null),
  status: z.enum(["OPEN", "COMPLETED", "VOIDED"]).optional().catch(undefined),
  q: text(40),
  limit: z.coerce.number().int().min(1).max(500).default(100).catch(100),
});
