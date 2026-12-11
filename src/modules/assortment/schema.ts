import { z } from "zod";

/** Validierung der Sortimentsanalyse (Oberfläche und REST-API) */

const decimal = (message: string) =>
  z.preprocess((v) => (typeof v === "string" ? v.trim().replace(",", ".") : typeof v === "number" ? String(v) : v), z.string({ error: message }).regex(/^\d{1,3}(\.\d{1,3})?$/, message));
const int = (min: number, max: number, message: string) => z.coerce.number({ error: message }).int(message).min(min, message).max(max, message);

export const assortmentSettingsSchema = z
  .object({
    periodCount: int(3, 36, "Bitte 3 bis 36 Perioden angeben."),
    aSharePercent: decimal("Bitte einen Anteil in Prozent angeben (z. B. 80)."),
    bSharePercent: decimal("Bitte einen Anteil in Prozent angeben (z. B. 95)."),
    xMaxCv: decimal("Bitte einen Variationskoeffizienten angeben (z. B. 0,5)."),
    yMaxCv: decimal("Bitte einen Variationskoeffizienten angeben (z. B. 1,0)."),
    slowMoverDays: int(7, 730, "Bitte 7 bis 730 Tage angeben."),
  })
  .superRefine((v, ctx) => {
    const a = Number(v.aSharePercent);
    const b = Number(v.bSharePercent);
    if (!(a > 0 && a < b)) ctx.addIssue({ code: "custom", path: ["aSharePercent"], message: "Die A-Grenze muss größer als 0 und kleiner als die B-Grenze sein." });
    if (!(b < 100)) ctx.addIssue({ code: "custom", path: ["bSharePercent"], message: "Die B-Grenze muss unter 100 % liegen." });
    const x = Number(v.xMaxCv);
    const y = Number(v.yMaxCv);
    if (!(x > 0 && x < y)) ctx.addIssue({ code: "custom", path: ["xMaxCv"], message: "Die X-Grenze muss größer als 0 und kleiner als die Y-Grenze sein." });
    if (!(y <= 10)) ctx.addIssue({ code: "custom", path: ["yMaxCv"], message: "Die Y-Grenze darf höchstens 10 sein." });
  });

export const ASSORTMENT_VIEWS = ["ALL", "CHANGES", "SLOW", "NO_SALES"] as const;
export const CELLS = ["AX", "AY", "AZ", "BX", "BY", "BZ", "CX", "CY", "CZ"] as const;

export const assortmentQuerySchema = z.object({
  view: z.enum(ASSORTMENT_VIEWS).catch("ALL").default("ALL"),
  cell: z.preprocess((v) => (v === "" ? undefined : v), z.enum(CELLS).optional().catch(undefined)),
  abc: z.preprocess((v) => (v === "" ? undefined : v), z.enum(["A", "B", "C"]).optional().catch(undefined)),
  categoryId: z.preprocess((v) => (v === "" ? undefined : v), z.uuid().optional().catch(undefined)),
  q: z.preprocess((v) => (typeof v === "string" ? v.trim() || undefined : v), z.string().max(100).optional()),
});

export const assortmentApplySchema = z.object({
  /** Nur diese Artikel übernehmen; leer = alle Artikel mit geänderter Klasse */
  productIds: z.array(z.uuid()).max(5000).default([]),
});
