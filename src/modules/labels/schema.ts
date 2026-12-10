import { z } from "zod";
import { labelLayoutSchema } from "./layout";

const text = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v ?? null), z.string().max(max).nullable());

/** Logo als Data-URL (PNG/JPEG), "keep" = unverändert übernehmen, null = entfernen */
export const logoInputSchema = z.union([z.literal("keep"), z.null(), z.string().regex(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/, "Logo muss ein PNG- oder JPEG-Bild sein.")]);

export const templateCreateSchema = z.object({
  name: z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string().min(1, "Bitte einen Namen angeben.").max(80)),
  description: text(300),
  layout: labelLayoutSchema,
  logo: logoInputSchema.default(null),
});

export const templateUpdateSchema = templateCreateSchema.extend({
  /** Version, auf der die Änderung beruht (optimistische Sperre) */
  baseVersion: z.int().min(1),
  changeNote: text(300),
  isActive: z.boolean().default(true),
});

export const JOB_STATUS = ["OPEN", "PRINTED", "CONFIRMED", "CANCELLED"] as const;
export const JOB_STATUS_LABELS: Record<(typeof JOB_STATUS)[number], string> = {
  OPEN: "Offen",
  PRINTED: "Gedruckt",
  CONFIRMED: "Ausgezeichnet",
  CANCELLED: "Storniert",
};
export const JOB_STATUS_VARIANT: Record<string, "warning" | "accent" | "success" | "outline"> = { OPEN: "warning", PRINTED: "accent", CONFIRMED: "success", CANCELLED: "outline" };
export const JOB_PURPOSE_LABELS: Record<string, string> = { START: "Neuer Preis", END: "Aktionsende", CURRENT: "Aktueller Preis" };

/** "2026-12-08" → "08.12.2026" */
export function fmtIsoDate(d: string | null): string {
  if (!d) return "–";
  const [y, m, day] = d.slice(0, 10).split("-");
  return `${day}.${m}.${y}`;
}

export const JOB_SOURCE_LABELS: Record<string, string> = { MANUAL: "Manuell", PRICE_CHANGE: "Preisänderung", GOODS_RECEIPT: "Wareneingang" };

export const jobCreateSchema = z
  .object({
    title: text(120),
    templateId: z.uuid("Bitte eine Vorlage wählen."),
    priceListId: z.uuid("Bitte eine Preisliste wählen."),
    productIds: z.array(z.uuid()).max(1000).default([]),
    categoryId: z.preprocess((v) => (v === "" ? null : v ?? null), z.uuid().nullable()),
    quantity: z.coerce.number().int().min(1, "Mindestens 1.").max(500, "Höchstens 500.").default(1),
  })
  .superRefine((v, ctx) => {
    if (!v.productIds.length && !v.categoryId) ctx.addIssue({ code: "custom", path: ["productIds"], message: "Bitte Artikel oder eine Warengruppe auswählen." });
  });

export const jobItemsSchema = z.object({
  productIds: z.array(z.uuid()).min(1, "Bitte mindestens einen Artikel auswählen.").max(1000),
  quantity: z.coerce.number().int().min(1).max(500).default(1),
});

export const jobActionSchema = z.object({ action: z.enum(["CONFIRM", "CANCEL"]) });
