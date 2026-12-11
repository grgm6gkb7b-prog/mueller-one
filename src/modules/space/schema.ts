import { z } from "zod";
import { FIXTURE_TYPES } from "./labels";

/**
 * Validierung der Eingaben des Flächenmanagements (Oberfläche und REST-API). Maße in ganzen Zentimetern.
 */

const text = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v ?? null), z.string().max(max, `Maximal ${max} Zeichen erlaubt.`).nullable());
const requiredText = (max: number, message: string) => z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string({ error: message }).min(1, message).max(max, `Maximal ${max} Zeichen erlaubt.`));
const optionalUuid = z.preprocess((v) => (v === "" || v === undefined ? null : v), z.uuid().nullable());
const int = (min: number, max: number, label: string) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() !== "" ? Number(v.trim().replace(",", ".")) : v), z.number({ error: `Bitte ${label} angeben.` }).int(`${label[0].toUpperCase()}${label.slice(1)}: bitte eine ganze Zahl angeben.`).min(min, `${label[0].toUpperCase()}${label.slice(1)}: mindestens ${min}.`).max(max, `${label[0].toUpperCase()}${label.slice(1)}: höchstens ${max}.`));
const optionalInt = (min: number, max: number, label: string) => z.preprocess((v) => (v === "" || v === undefined ? null : v), int(min, max, label).nullable());

export const fixtureSchema = z.object({
  code: requiredText(20, "Bitte eine Regalnummer angeben."),
  name: requiredText(100, "Bitte eine Bezeichnung angeben."),
  type: z.enum(FIXTURE_TYPES, { error: "Bitte eine Regalart wählen." }).default("SHELF"),
  categoryId: optionalUuid.default(null),
  locationId: optionalUuid.default(null),
  x: int(0, 100000, "die Position links (x)"),
  y: int(0, 100000, "die Position oben (y)"),
  widthCm: int(10, 10000, "die Breite"),
  depthCm: int(10, 10000, "die Tiefe"),
  rotation: z.preprocess((v) => (typeof v === "string" ? Number(v) : v ?? 0), z.union([z.literal(0), z.literal(90)], { error: "Drehung: 0 oder 90 Grad." })),
  shelfCount: int(1, 12, "die Anzahl Böden"),
  note: text(500),
});
export const fixtureCreateSchema = fixtureSchema.extend({ storeId: optionalUuid.default(null) });
export const fixtureUpdateSchema = fixtureSchema.extend({ isActive: z.boolean().default(true), version: z.int().min(1) });

export const placementCreateSchema = z.object({
  productId: z.uuid("Bitte einen Artikel wählen."),
  shelfNo: int(1, 12, "den Regalboden"),
  /** Position von links; ohne Angabe ans Ende des Bodens */
  position: optionalInt(1, 999, "die Position").default(null),
  facings: int(1, 99, "die Facings"),
  unitsPerFacing: int(1, 9999, "die Stückzahl je Facing").default(1),
  facingWidthCm: optionalInt(1, 1000, "die Breite je Facing").default(null),
  note: text(300),
});
export const placementUpdateSchema = placementCreateSchema.omit({ productId: true }).extend({ position: int(1, 999, "die Position") });

export const floorSchema = z
  .object({
    floorWidthCm: optionalInt(100, 100000, "die Breite der Fläche").default(null),
    floorDepthCm: optionalInt(100, 100000, "die Tiefe der Fläche").default(null),
  })
  .refine((v) => (v.floorWidthCm === null) === (v.floorDepthCm === null), { message: "Bitte Breite und Tiefe angeben oder beide leer lassen.", path: ["floorDepthCm"] });

export const spaceQuerySchema = z.object({ storeId: z.preprocess((v) => (v === "" ? undefined : v), z.uuid().optional().catch(undefined)) });
