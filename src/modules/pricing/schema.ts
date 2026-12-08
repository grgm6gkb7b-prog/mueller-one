import { z } from "zod";
import { decimalString } from "@/modules/products/schema";

/** Validierung der Eingaben im Preismanagement (UI und REST-API). */

const percent = (label: string) =>
  decimalString({ scale: 2, min: 0, label }).refine((v) => v === null || Number(v) < 100, `${label} muss kleiner als 100 % sein.`);

const isoDateTime = z.preprocess(
  (v) => (v === "" || v === undefined ? null : v),
  z.iso.datetime({ offset: true, error: "Bitte ein gültiges Datum mit Uhrzeit angeben." }).nullable(),
);

export const PRICE_TYPES = ["REGULAR", "PROMOTION"] as const;
export const PRICE_TYPE_LABELS: Record<(typeof PRICE_TYPES)[number], string> = { REGULAR: "Normalpreis", PROMOTION: "Aktionspreis" };
export const PRICE_STATUS_LABELS: Record<string, string> = {
  PENDING_APPROVAL: "Wartet auf Freigabe",
  APPROVED: "Freigegeben",
  REJECTED: "Abgelehnt",
  CANCELLED: "Zurückgezogen",
};

export const priceProposalSchema = z.object({
  priceListId: z.uuid("Bitte eine Preisliste wählen."),
  type: z.enum(PRICE_TYPES),
  grossPrice: decimalString({ scale: 2, positive: true, label: "Verkaufspreis" }).refine((v) => v !== null, "Bitte einen Verkaufspreis eingeben."),
  /** null = sofort */
  validFrom: isoDateTime,
  validTo: isoDateTime,
  reason: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : typeof v === "string" ? v.trim() : v ?? null), z.string().max(500).nullable()),
});
export type PriceProposal = z.infer<typeof priceProposalSchema>;

export const BASE_PRICE_UNITS = ["KG", "L", "M", "M2", "M3"] as const;

export const conditionSchema = z.object({
  supplierId: z.uuid(),
  discountPercent: percent("Sofortrabatt"),
  freightCostAmount: decimalString({ scale: 4, min: 0, label: "Bezugskosten" }),
  freightCostPercent: percent("Bezugskosten (%)"),
  backendDiscountPercent: percent("Nachgelagerte Konditionen"),
});

export const pricingParamsSchema = z
  .object({
    targetMarginPercent: percent("Zielspanne"),
    minMarginPercent: percent("Mindestspanne"),
    minPriceGross: decimalString({ scale: 2, min: 0, label: "Preisuntergrenze" }),
    contentQuantity: decimalString({ scale: 4, positive: true, label: "Füllmenge" }),
    contentUnit: z.preprocess((v) => (v === "" || v === undefined ? null : v), z.enum(BASE_PRICE_UNITS).nullable()),
    conditions: z.array(conditionSchema).max(50).default([]),
  })
  .superRefine((v, ctx) => {
    if ((v.contentQuantity === null) !== (v.contentUnit === null)) {
      ctx.addIssue({ code: "custom", path: ["contentUnit"], message: "Füllmenge und Grundpreiseinheit nur gemeinsam angeben." });
    }
    if (v.targetMarginPercent !== null && v.minMarginPercent !== null && Number(v.minMarginPercent) > Number(v.targetMarginPercent)) {
      ctx.addIssue({ code: "custom", path: ["minMarginPercent"], message: "Die Mindestspanne darf nicht über der Zielspanne liegen." });
    }
  });
export type PricingParamsInput = z.infer<typeof pricingParamsSchema>;

export const ROUNDING_RULES = ["CENT", "NINE", "NINETY_NINE"] as const;

export const pricingSettingsSchema = z
  .object({
    approvalThresholdPercent: decimalString({ scale: 2, min: 0, label: "Freigabeschwelle" }).refine((v) => v !== null && Number(v) <= 100, "Wert zwischen 0 und 100 angeben."),
    approvalAlways: z.boolean(),
    defaultTargetMarginPercent: percent("Zielspanne").refine((v) => v !== null, "Pflichtfeld."),
    defaultMinMarginPercent: percent("Mindestspanne").refine((v) => v !== null, "Pflichtfeld."),
    roundingRule: z.enum(ROUNDING_RULES),
    autoLabelJobs: z.boolean(),
    defaultLabelTemplateId: z.preprocess((v) => (v === "" || v === undefined ? null : v), z.uuid().nullable()),
  })
  .superRefine((v, ctx) => {
    if (Number(v.defaultMinMarginPercent) > Number(v.defaultTargetMarginPercent)) {
      ctx.addIssue({ code: "custom", path: ["defaultMinMarginPercent"], message: "Die Mindestspanne darf nicht über der Zielspanne liegen." });
    }
  });
export type PricingSettingsInput = z.infer<typeof pricingSettingsSchema>;

export const approvalDecisionSchema = z
  .object({
    decision: z.enum(["APPROVE", "REJECT"]),
    comment: z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v ?? null), z.string().max(500).nullable()),
  })
  .superRefine((v, ctx) => {
    if (v.decision === "REJECT" && !v.comment) ctx.addIssue({ code: "custom", path: ["comment"], message: "Bitte eine Begründung für die Ablehnung angeben." });
  });

export const PRICING_FILTERS = ["ALL", "NO_PRICE", "NO_COST", "NEGATIVE_MARGIN", "BELOW_TARGET", "PENDING", "PROMOTION"] as const;
export const PRICING_FILTER_LABELS: Record<(typeof PRICING_FILTERS)[number], string> = {
  ALL: "Alle Artikel",
  NO_PRICE: "Ohne Verkaufspreis",
  NO_COST: "Ohne Einkaufspreis",
  NEGATIVE_MARGIN: "Negative Marge",
  BELOW_TARGET: "Unter Zielspanne",
  PENDING: "Freigabe offen",
  PROMOTION: "Aktion läuft",
};

export const pricingListQuerySchema = z.object({
  q: z.preprocess((v) => (typeof v === "string" ? v.trim() || undefined : v), z.string().max(100).optional()),
  filter: z.enum(PRICING_FILTERS).default("ALL"),
  categoryId: z.preprocess((v) => (v === "" ? undefined : v), z.uuid().optional()),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(10).max(200).default(50),
});
export type PricingListQuery = z.infer<typeof pricingListQuerySchema>;
