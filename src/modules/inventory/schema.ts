import { z } from "zod";
import { REASON_REQUIRED } from "./labels";
import { checkQuantity, normalizeQuantityInput } from "./quantity";

/**
 * Validierung der Eingaben in Bestand, Wareneingang und Inventur (Oberfläche und REST-API).
 * Mengen werden als Dezimalstring in Basiseinheit übertragen ("1.5" oder "1,5").
 * Die Prüfung der zulässigen Nachkommastellen je Einheit erfolgt zusätzlich serverseitig je Artikel.
 */

const text = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v ?? null), z.string().max(max).nullable());
const requiredText = (max: number, message: string) => z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string({ error: message }).min(1, message).max(max));

/** Positive Menge, höchstens 3 Nachkommastellen */
export const quantitySchema = z.preprocess(
  (v) => normalizeQuantityInput(v) ?? v,
  z.string({ error: "Bitte eine Menge angeben." }).superRefine((v, ctx) => {
    const r = checkQuantity(v);
    if (!r.ok) ctx.addIssue({ code: "custom", message: r.message });
  }),
);
/** Menge ≥ 0 (z. B. Zählmenge, erhaltene Menge) */
export const quantityOrZeroSchema = z.preprocess(
  (v) => normalizeQuantityInput(v) ?? v,
  z.string({ error: "Bitte eine Menge angeben." }).superRefine((v, ctx) => {
    const r = checkQuantity(v, { allowZero: true });
    if (!r.ok) ctx.addIssue({ code: "custom", message: r.message });
  }),
);
const optionalQuantity = z.preprocess((v) => (v === "" || v === undefined ? null : v), quantityOrZeroSchema.nullable());

/** Idempotenzschlüssel, vom Client je Vorgang erzeugt (z. B. UUID). Wiederholte Übermittlung → genau eine Buchung. */
export const idempotencyKeySchema = z.preprocess(
  (v) => (typeof v === "string" ? v.trim() : v),
  z.string({ error: "Idempotenzschlüssel fehlt." }).min(8, "Idempotenzschlüssel ist zu kurz.").max(100).regex(/^[A-Za-z0-9._:-]+$/, "Idempotenzschlüssel enthält unzulässige Zeichen."),
);

const bucketWithoutReserved = z.enum(["UNRESTRICTED", "BLOCKED", "DAMAGED"], { error: "Bitte eine Bestandsart wählen." });
const uuid = (msg: string) => z.uuid(msg);

const common = {
  idempotencyKey: idempotencyKeySchema,
  productId: uuid("Bitte einen Artikel wählen."),
  locationId: uuid("Bitte einen Lagerplatz wählen."),
  quantity: quantitySchema,
  reason: text(200),
  note: text(500),
};

export const manualPostingSchema = z
  .discriminatedUnion("type", [
    z.object({ type: z.enum(["OPENING_BALANCE", "CUSTOMER_RETURN"]), ...common, toBucket: bucketWithoutReserved.default("UNRESTRICTED") }),
    z.object({ type: z.enum(["SALE", "SUPPLIER_RETURN", "WRITE_OFF", "BREAKAGE", "THEFT"]), ...common, fromBucket: bucketWithoutReserved.default("UNRESTRICTED") }),
    z.object({ type: z.literal("TRANSFER"), ...common, toLocationId: uuid("Bitte den Ziel-Lagerplatz wählen."), bucket: bucketWithoutReserved.default("UNRESTRICTED") }),
    z.object({ type: z.literal("STATUS_CHANGE"), ...common, fromBucket: bucketWithoutReserved, toBucket: bucketWithoutReserved }),
    z.object({
      type: z.enum(["PACK_CONVERSION", "DISPLAY_BREAKDOWN"]),
      ...common,
      targets: z
        .array(z.object({ productId: uuid("Bitte einen Zielartikel wählen."), quantity: quantitySchema }))
        .min(1, "Bitte mindestens einen Zielartikel angeben.")
        .max(50, "Höchstens 50 Zielartikel."),
    }),
  ], { error: "Bitte eine Buchungsart wählen." })
  .superRefine((v, ctx) => {
    if (REASON_REQUIRED.includes(v.type) && !v.reason) ctx.addIssue({ code: "custom", path: ["reason"], message: "Bitte einen Grund angeben." });
    if (v.type === "TRANSFER" && v.toLocationId === v.locationId) ctx.addIssue({ code: "custom", path: ["toLocationId"], message: "Ziel und Quelle müssen verschieden sein." });
    if (v.type === "STATUS_CHANGE" && v.fromBucket === v.toBucket) ctx.addIssue({ code: "custom", path: ["toBucket"], message: "Bitte eine andere Bestandsart wählen." });
    if ((v.type === "PACK_CONVERSION" || v.type === "DISPLAY_BREAKDOWN") && v.targets.some((t) => t.productId === v.productId)) {
      ctx.addIssue({ code: "custom", path: ["targets"], message: "Ausgangs- und Zielartikel müssen verschieden sein." });
    }
  });
export type ManualPostingInput = z.infer<typeof manualPostingSchema>;

export const reversalSchema = z.object({ reason: requiredText(200, "Bitte einen Grund für das Storno angeben.") });

export const stockListQuerySchema = z.object({
  q: z.preprocess((v) => (typeof v === "string" ? v.trim() || undefined : v), z.string().max(100).optional()),
  warehouseId: z.preprocess((v) => (v === "" ? undefined : v), z.uuid().optional()),
  filter: z.enum(["ALL", "NEGATIVE", "BELOW_MIN", "RESERVED", "BLOCKED", "DAMAGED", "NO_STOCK"]).default("ALL"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type StockListQuery = z.infer<typeof stockListQuerySchema>;
export const STOCK_FILTER_LABELS: Record<StockListQuery["filter"], string> = {
  ALL: "Alle mit Bestand",
  NEGATIVE: "Negativer Bestand",
  BELOW_MIN: "Unter Mindestbestand",
  RESERVED: "Mit Reservierung",
  BLOCKED: "Gesperrt",
  DAMAGED: "Beschädigt",
  NO_STOCK: "Ohne Bestand",
};

export const movementQuerySchema = z.object({
  productId: z.preprocess((v) => (v === "" ? undefined : v), z.uuid().optional()),
  locationId: z.preprocess((v) => (v === "" ? undefined : v), z.uuid().optional()),
  type: z.preprocess((v) => (v === "" ? undefined : v), z.string().max(40).optional()),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

// ─── Reservierungen ──────────────────────────────────────────
export const reservationCreateSchema = z.object({
  idempotencyKey: idempotencyKeySchema,
  productId: uuid("Bitte einen Artikel wählen."),
  locationId: uuid("Bitte einen Lagerplatz wählen."),
  quantity: quantitySchema,
  reference: requiredText(120, "Bitte einen Bezug angeben, z. B. Kundenname oder Auftragsnummer."),
  note: text(500),
  expiresAt: z.preprocess((v) => (v === "" || v === undefined ? null : v), z.iso.datetime({ offset: true, error: "Bitte ein gültiges Datum angeben." }).nullable()),
});
export const reservationCloseSchema = z.object({ action: z.enum(["RELEASE", "CONSUME"]), reason: text(200) });

// ─── Einstellungen und Lagerstruktur ─────────────────────────
export const inventorySettingsSchema = z.object({
  negativeStockPolicy: z.enum(["ALLOW", "WARN", "BLOCK"]),
  receiptLabelMode: z.enum(["NONE", "NEW_ITEMS", "ALL"]),
  auditApprovalThreshold: z.preprocess(
    (v) => normalizeQuantityInput(v) ?? v,
    z.string({ error: "Bitte einen Betrag angeben." }).regex(/^\d{1,10}(\.\d{1,2})?$/, "Bitte einen Betrag ≥ 0 mit höchstens 2 Nachkommastellen angeben."),
  ),
  defaultReceivingLocationId: z.preprocess((v) => (v === "" || v === undefined ? null : v), z.uuid().nullable()),
});

const code = (label: string) => requiredText(30, `Bitte ${label} angeben.`).pipe(z.string().regex(/^[A-Za-z0-9ÄÖÜäöüß._\-/ ]+$/, "Nur Buchstaben, Ziffern, Leerzeichen und . _ - / erlaubt."));
export const structureCreateSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("STORE"), code: code("ein Kürzel"), name: requiredText(100, "Bitte einen Namen angeben."), city: text(100) }),
  z.object({ kind: z.literal("WAREHOUSE"), storeId: uuid("Bitte einen Markt wählen."), code: code("ein Kürzel"), name: requiredText(100, "Bitte einen Namen angeben.") }),
  z.object({ kind: z.literal("LOCATION"), warehouseId: uuid("Bitte ein Lager wählen."), code: code("eine Lagerplatznummer"), zone: text(60), description: text(200) }),
]);
export const locationUpdateSchema = z.object({ zone: text(60), description: text(200), isActive: z.boolean() });
const optInt = (min: number, max: number, label: string) =>
  z.preprocess(
    (v) => (v === "" || v === undefined || v === null ? null : typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v.trim()) : v),
    z.number({ error: `Bitte ${label} als ganze Zahl angeben.` }).int(`Bitte ${label} als ganze Zahl angeben.`).min(min, `Mindestens ${min}.`).max(max, `Höchstens ${max}.`).nullable(),
  );
const reqInt = (min: number, max: number, label: string) => optInt(min, max, label).refine((v) => v !== null, `Bitte ${label} angeben.`).transform((v) => v as number);
export const storeUpdateSchema = z.object({
  name: requiredText(100, "Bitte einen Namen angeben."),
  street: text(150),
  postalCode: text(10),
  city: text(100),
  country: z.preprocess((v) => (typeof v === "string" ? v.trim().toUpperCase() || "DE" : v ?? "DE"), z.string().regex(/^[A-Z]{2}$/, "Bitte den Ländercode mit zwei Buchstaben angeben (z. B. DE).")),
  isActive: z.boolean(),
});
export const warehouseUpdateSchema = z.object({ name: requiredText(100, "Bitte einen Namen angeben."), isActive: z.boolean() });
export const locationSeriesSchema = z.object({
  warehouseId: uuid("Bitte ein Lager wählen."),
  aisleFrom: requiredText(3, "Bitte den ersten Gang angeben."),
  aisleTo: requiredText(3, "Bitte den letzten Gang angeben."),
  rackFrom: reqInt(1, 99, "das erste Regal"),
  rackTo: reqInt(1, 99, "das letzte Regal"),
  levelFrom: optInt(1, 99, "das erste Fach"),
  levelTo: optInt(1, 99, "das letzte Fach"),
  zone: text(60),
  preview: z.boolean().default(false),
});

// ─── Wareneingang ────────────────────────────────────────────
export const receiptCreateSchema = z.object({
  supplierId: uuid("Bitte einen Lieferanten wählen."),
  deliveryNoteNumber: requiredText(60, "Bitte die Lieferscheinnummer angeben."),
  deliveryNoteDate: z.preprocess((v) => (v === "" || v === undefined ? null : v), z.iso.date({ error: "Bitte ein gültiges Datum angeben." }).nullable()),
  purchaseOrderReference: text(60),
  /** Bestellung, gegen die geliefert wird: Positionen und Sollmengen kommen dann aus der Bestellung */
  purchaseOrderId: z.preprocess((v) => (v === "" || v === undefined ? null : v), z.uuid("Bitte eine gültige Bestellung wählen.").nullable()).default(null),
  locationId: uuid("Bitte einen Ziellagerplatz wählen."),
  note: text(500),
});
export const receiptUpdateSchema = receiptCreateSchema.omit({ supplierId: true, purchaseOrderId: true }).extend({ version: z.int().min(1) });

export const receiptScanSchema = z
  .object({
    /** Barcode, Artikelnummer oder Lieferantenartikelnummer */
    code: z.preprocess((v) => (typeof v === "string" ? v.trim() || undefined : v), z.string().max(60).optional()),
    productId: z.preprocess((v) => (v === "" ? undefined : v), z.uuid().optional()),
    quantity: quantitySchema.default("1"),
    damaged: z.boolean().default(false),
  })
  .refine((v) => v.code || v.productId, { message: "Bitte einen Barcode scannen oder einen Artikel wählen.", path: ["code"] });

export const receiptItemUpdateSchema = z.object({
  expectedQuantity: optionalQuantity,
  receivedQuantity: quantityOrZeroSchema,
  damagedQuantity: quantityOrZeroSchema,
  locationId: uuid("Bitte einen Lagerplatz wählen."),
  rejected: z.boolean().default(false),
  note: text(300),
});

export const receiptCancelSchema = z.object({ reason: requiredText(200, "Bitte einen Grund angeben.") });

// ─── Inventur ────────────────────────────────────────────────
export const sessionCreateSchema = z
  .object({
    title: requiredText(120, "Bitte eine Bezeichnung angeben."),
    kind: z.enum(["FULL", "PARTIAL"]),
    warehouseId: uuid("Bitte ein Lager wählen."),
    locationIds: z.array(z.uuid()).max(500).default([]),
    categoryId: z.preprocess((v) => (v === "" || v === undefined ? null : v), z.uuid().nullable()),
    blind: z.boolean().default(true),
    note: text(500),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "PARTIAL" && !v.locationIds.length && !v.categoryId) {
      ctx.addIssue({ code: "custom", path: ["locationIds"], message: "Bitte Lagerplätze oder eine Warengruppe für die Teilinventur wählen." });
    }
  });

export const countSchema = z
  .object({
    code: z.preprocess((v) => (typeof v === "string" ? v.trim() || undefined : v), z.string().max(60).optional()),
    productId: z.preprocess((v) => (v === "" ? undefined : v), z.uuid().optional()),
    locationId: uuid("Bitte den Lagerplatz wählen."),
    quantity: quantityOrZeroSchema,
    mode: z.enum(["SET", "ADD"]).default("SET"),
  })
  .refine((v) => v.code || v.productId, { message: "Bitte einen Barcode scannen oder einen Artikel wählen.", path: ["code"] });

export const recountSchema = z.object({ itemIds: z.array(z.uuid()).min(1, "Bitte Positionen auswählen.").max(1000) });
export const sessionPostSchema = z.object({ zeroUncounted: z.boolean().default(false) });
