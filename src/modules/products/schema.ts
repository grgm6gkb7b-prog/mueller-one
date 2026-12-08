import { z, type ZodError } from "zod";
import { isValidGtin, normalizeBarcode } from "./gtin";

/**
 * Validierungsregeln für Artikelstammdaten (Eingabe über UI, REST-API und Import).
 * Harte Regeln führen zur Ablehnung. Fachliche Unvollständigkeiten und Widersprüche
 * werden zusätzlich im Data Quality Score bewertet (quality.ts).
 */

export const PRODUCT_STATUS = ["DRAFT", "ACTIVE", "PHASE_OUT", "BLOCKED", "DELISTED"] as const;
export const ASSORTMENT_TYPES = ["CORE", "SUPPLEMENTARY", "SEASONAL", "SPECIAL_ORDER"] as const;
export const ABC_CLASSES = ["A", "B", "C"] as const;
export const XYZ_CLASSES = ["X", "Y", "Z"] as const;

export const STATUS_LABELS: Record<(typeof PRODUCT_STATUS)[number], string> = {
  DRAFT: "In Anlage",
  ACTIVE: "Aktiv",
  PHASE_OUT: "Auslauf",
  BLOCKED: "Gesperrt",
  DELISTED: "Ausgelistet",
};

export const ASSORTMENT_LABELS: Record<(typeof ASSORTMENT_TYPES)[number], string> = {
  CORE: "Kernsortiment",
  SUPPLEMENTARY: "Ergänzungssortiment",
  SEASONAL: "Saisonsortiment",
  SPECIAL_ORDER: "Sonderbeschaffung",
};

const emptyToNull = (v: unknown) => (v === "" || v === undefined ? null : v);
const trimmed = (v: unknown) => (typeof v === "string" ? v.trim() : v);

const optionalText = (max: number) =>
  z.preprocess(
    (v) => emptyToNull(trimmed(v)),
    z.string().max(max, `Maximal ${max} Zeichen erlaubt.`).nullable(),
  );

/**
 * Dezimalzahl als String (verlustfrei für Prisma.Decimal). Akzeptiert deutsche
 * Schreibweise mit Komma ("12,5") und Zahlen. Tausenderpunkte sind nicht erlaubt,
 * da "1.000" sonst mehrdeutig wäre.
 */
export function decimalString(opts: { scale: number; min?: number; positive?: boolean; label?: string }) {
  return z.preprocess(
    (v) => {
      if (v === null || v === undefined) return null;
      if (typeof v === "number") return Number.isFinite(v) ? String(v) : "ungültig";
      if (typeof v === "string") {
        const s = v.trim().replace(",", ".");
        return s === "" ? null : s;
      }
      return v;
    },
    z
      .string()
      .regex(/^-?\d{1,12}(\.\d+)?$/, "Bitte eine gültige Zahl eingeben (z. B. 12,5).")
      .refine((s) => (s.split(".")[1]?.length ?? 0) <= opts.scale, `Höchstens ${opts.scale} Nachkommastellen.`)
      .refine((s) => (opts.positive ? Number(s) > 0 : true), "Der Wert muss größer als 0 sein.")
      .refine((s) => (opts.min !== undefined ? Number(s) >= opts.min : true), `Der Wert darf nicht kleiner als ${opts.min} sein.`)
      .nullable(),
  );
}

const quantity = (positive = false) => decimalString({ scale: 3, min: 0, positive });
const money = () => decimalString({ scale: 4, min: 0 });

const optionalInt = (min: number, max: number) =>
  z.preprocess(
    (v) => {
      const e = emptyToNull(trimmed(v));
      if (typeof e === "string" && /^-?\d+$/.test(e)) return Number(e);
      return e;
    },
    z
      .number({ error: "Bitte eine ganze Zahl eingeben." })
      .int("Bitte eine ganze Zahl eingeben.")
      .min(min, `Mindestens ${min}.`)
      .max(max, `Höchstens ${max}.`)
      .nullable(),
  );

const uuidOrNull = z.preprocess(emptyToNull, z.uuid("Ungültige Auswahl.").nullable());

const gtinField = z.preprocess(
  (v) => (typeof v === "string" ? emptyToNull(normalizeBarcode(v)) : emptyToNull(v)),
  z
    .string()
    .refine(isValidGtin, "Ungültige GTIN/EAN: Länge (8, 12, 13, 14 Ziffern) oder Prüfziffer stimmt nicht.")
    .nullable(),
);

const barcodeList = z.preprocess(
  (v) => {
    if (typeof v === "string") return v.split(/[\n,;]+/);
    return v ?? [];
  },
  z
    .array(z.string())
    .transform((arr) => Array.from(new Set(arr.map((s) => normalizeBarcode(s)).filter(Boolean))))
    .pipe(
      z
        .array(z.string().max(48, "Barcode zu lang (max. 48 Zeichen).").regex(/^[\x21-\x7E]+$/, "Barcode enthält unzulässige Zeichen."))
        .max(20, "Höchstens 20 weitere Barcodes."),
    ),
);

const boolField = z.preprocess((v) => {
  if (typeof v === "string") return ["1", "true", "ja", "x", "yes", "j"].includes(v.trim().toLowerCase());
  return v ?? false;
}, z.boolean());

export const supplierLinkSchema = z.object({
  supplierId: z.uuid("Bitte einen Lieferanten auswählen."),
  supplierArticleNumber: optionalText(60),
  isPreferred: boolField.default(false),
  listPurchasePrice: money(),
  minOrderQuantity: quantity(true),
  leadTimeDays: optionalInt(0, 365),
});

export const productFieldsSchema = z.object({
  articleNumber: z.preprocess(
    trimmed,
    z
      .string({ error: "Artikelnummer ist erforderlich." })
      .min(1, "Artikelnummer ist erforderlich.")
      .max(40, "Maximal 40 Zeichen erlaubt.")
      .regex(/^[A-Za-z0-9._\-/]+$/, "Nur Buchstaben, Ziffern sowie . _ - / erlaubt (keine Leerzeichen)."),
  ),
  name: z.preprocess(
    trimmed,
    z
      .string({ error: "Artikelbezeichnung ist erforderlich." })
      .min(2, "Artikelbezeichnung ist erforderlich (mind. 2 Zeichen).")
      .max(120, "Maximal 120 Zeichen erlaubt."),
  ),
  shortDescription: optionalText(255),
  longDescription: optionalText(5000),
  brand: optionalText(80),
  manufacturer: optionalText(80),
  manufacturerArticleNumber: optionalText(60),
  gtin: gtinField,
  additionalBarcodes: barcodeList,
  categoryId: uuidOrNull,
  taxCodeId: uuidOrNull,
  baseUnitId: z.uuid("Bitte eine Basiseinheit auswählen."),
  salesUnitId: uuidOrNull,
  purchaseUnitId: uuidOrNull,
  /** 1 Einkaufseinheit = X Basiseinheiten */
  purchaseUnitFactor: decimalString({ scale: 6, positive: true }),
  packagingQuantity: quantity(true),
  status: z.enum(PRODUCT_STATUS, { error: "Ungültiger Status." }).default("DRAFT"),
  assortmentType: z.enum(ASSORTMENT_TYPES, { error: "Ungültige Sortimentsart." }).default("CORE"),
  season: optionalText(40),
  serialNumberRequired: boolField.default(false),
  depositRequired: boolField.default(false),
  depositAmount: money(),
  minStock: quantity(),
  safetyStock: quantity(),
  targetStock: quantity(),
  replenishmentDays: optionalInt(0, 365),
  defaultLocation: optionalText(40),
  abcClass: z.preprocess(emptyToNull, z.enum(ABC_CLASSES).nullable()),
  xyzClass: z.preprocess(emptyToNull, z.enum(XYZ_CLASSES).nullable()),
  suppliers: z
    .array(supplierLinkSchema)
    .max(20, "Höchstens 20 Lieferanten je Artikel.")
    .refine((list) => new Set(list.map((s) => s.supplierId)).size === list.length, "Jeder Lieferant darf nur einmal zugeordnet sein.")
    .refine((list) => list.filter((s) => s.isPreferred).length <= 1, "Nur ein Hauptlieferant erlaubt.")
    .default([]),
});

export type ProductFieldsInput = z.input<typeof productFieldsSchema>;
export type ProductFields = z.output<typeof productFieldsSchema>;

/** Prüfungen, die mehrere Felder betreffen und zwingend erfüllt sein müssen. */
export function crossFieldErrors(p: ProductFields): Record<string, string[]> {
  const errors: Record<string, string[]> = {};
  const add = (field: string, msg: string) => (errors[field] ??= []).push(msg);

  if (p.purchaseUnitId && p.purchaseUnitId !== p.baseUnitId && !p.purchaseUnitFactor) {
    add("purchaseUnitFactor", "Bitte den Umrechnungsfaktor zur Basiseinheit angeben.");
  }
  if (p.purchaseUnitId === p.baseUnitId && p.purchaseUnitFactor && Number(p.purchaseUnitFactor) !== 1) {
    add("purchaseUnitFactor", "Einkaufseinheit entspricht der Basiseinheit – der Faktor muss 1 sein.");
  }
  if (p.depositAmount && !p.depositRequired) {
    add("depositAmount", "Pfandbetrag nur bei pfandpflichtigen Artikeln angeben.");
  }
  if (p.gtin && p.additionalBarcodes.includes(p.gtin)) {
    add("additionalBarcodes", "Die Haupt-GTIN darf nicht zusätzlich als weiterer Barcode erfasst werden.");
  }
  return errors;
}

export const productCreateSchema = productFieldsSchema;

export const productUpdateSchema = productFieldsSchema.extend({
  version: z.number({ error: "Version fehlt." }).int().min(1),
});

export function zodToFieldErrors(error: ZodError): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.length ? issue.path.join(".") : "_form";
    (result[key] ??= []).push(issue.message);
  }
  return result;
}

export const productListQuerySchema = z.object({
  q: z.preprocess(trimmed, z.string().max(100).optional()),
  status: z.enum(PRODUCT_STATUS).optional(),
  assortmentType: z.enum(ASSORTMENT_TYPES).optional(),
  categoryId: z.uuid().optional(),
  maxQuality: z.coerce.number().int().min(0).max(100).optional(),
  sort: z
    .enum(["articleNumber", "name", "brand", "status", "qualityScore", "updatedAt", "createdAt"])
    .default("articleNumber"),
  dir: z.enum(["asc", "desc"]).default("asc"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export type ProductListQuery = z.output<typeof productListQuerySchema>;
