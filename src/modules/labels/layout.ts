import QRCode from "qrcode";
import { z } from "zod";
import { bitsToBars, encodeGtin } from "./barcode";
import { FONT_WIDTHS } from "./font-metrics";

/**
 * Etikettenlayout: Schema der Vorlagen, Formatvorlagen und eine reine Layout-Funktion, die
 * aus Vorlage und Etiketteninhalt die Elemente in Millimetern berechnet. PDF-Erzeugung
 * (Server) und Vorschau (Browser) verwenden dieselben Elemente – die Vorschau zeigt daher
 * genau das, was gedruckt wird.
 */

// ─────────────────────────────────────────────────────────────
// Schema
// ─────────────────────────────────────────────────────────────

const mm = (min: number, max: number) => z.number().min(min).max(max);

export const labelFormatSchema = z
  .object({
    /** SHEET: mehrere Etiketten auf einem Bogen (z. B. A4); SINGLE: ein Etikett je Seite (Rollendrucker, Schilder) */
    kind: z.enum(["SHEET", "SINGLE"]),
    pageWidthMm: mm(20, 500),
    pageHeightMm: mm(15, 500),
    labelWidthMm: mm(20, 500),
    labelHeightMm: mm(15, 500),
    columns: z.int().min(1).max(10),
    rows: z.int().min(1).max(30),
    marginTopMm: mm(0, 100),
    marginLeftMm: mm(0, 100),
    gapXMm: mm(0, 50),
    gapYMm: mm(0, 50),
  })
  .superRefine((f, ctx) => {
    const w = f.marginLeftMm + f.columns * f.labelWidthMm + (f.columns - 1) * f.gapXMm;
    const h = f.marginTopMm + f.rows * f.labelHeightMm + (f.rows - 1) * f.gapYMm;
    if (w > f.pageWidthMm + 0.01) ctx.addIssue({ code: "custom", path: ["columns"], message: "Die Etiketten sind breiter als die Seite." });
    if (h > f.pageHeightMm + 0.01) ctx.addIssue({ code: "custom", path: ["rows"], message: "Die Etiketten sind höher als die Seite." });
    if (f.kind === "SINGLE" && (f.columns !== 1 || f.rows !== 1)) ctx.addIssue({ code: "custom", path: ["kind"], message: "Einzeletiketten haben genau eine Spalte und Zeile." });
  });

export const labelLayoutSchema = z.object({
  format: labelFormatSchema,
  fields: z.object({
    name: z.boolean(),
    price: z.boolean(),
    basePrice: z.boolean(),
    unit: z.boolean(),
    articleNumber: z.boolean(),
    barcode: z.boolean(),
    qrCode: z.boolean(),
    promotion: z.boolean(),
    logo: z.boolean(),
    validity: z.boolean(),
  }),
  qrContent: z.enum(["ARTICLE_NUMBER", "GTIN"]),
  style: z.object({
    nameFontSize: z.number().min(5).max(48),
    priceFontSize: z.number().min(8).max(200),
    accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Farbe als #RRGGBB angeben"),
    border: z.boolean(),
    paddingMm: mm(0, 20),
  }),
});

export type LabelLayout = z.infer<typeof labelLayoutSchema>;
export type LabelFormat = z.infer<typeof labelFormatSchema>;

export const FORMAT_PRESETS: { key: string; label: string; format: LabelFormat }[] = [
  {
    key: "A4_3x8",
    label: "A4-Bogen, 3 × 8 Etiketten (70 × 37 mm)",
    format: { kind: "SHEET", pageWidthMm: 210, pageHeightMm: 297, labelWidthMm: 70, labelHeightMm: 37, columns: 3, rows: 8, marginTopMm: 0.5, marginLeftMm: 0, gapXMm: 0, gapYMm: 0 },
  },
  {
    key: "A4_2x5",
    label: "A4-Bogen, 2 × 5 Regalschilder (105 × 57 mm)",
    format: { kind: "SHEET", pageWidthMm: 210, pageHeightMm: 297, labelWidthMm: 105, labelHeightMm: 57, columns: 2, rows: 5, marginTopMm: 6, marginLeftMm: 0, gapXMm: 0, gapYMm: 0 },
  },
  {
    key: "ROLL_60x40",
    label: "Etikettenrolle 60 × 40 mm (Etikettendrucker)",
    format: { kind: "SINGLE", pageWidthMm: 60, pageHeightMm: 40, labelWidthMm: 60, labelHeightMm: 40, columns: 1, rows: 1, marginTopMm: 0, marginLeftMm: 0, gapXMm: 0, gapYMm: 0 },
  },
  {
    key: "A6_SIGN",
    label: "Aktionsschild A6 quer (148 × 105 mm)",
    format: { kind: "SINGLE", pageWidthMm: 148, pageHeightMm: 105, labelWidthMm: 148, labelHeightMm: 105, columns: 1, rows: 1, marginTopMm: 0, marginLeftMm: 0, gapXMm: 0, gapYMm: 0 },
  },
];

export function defaultLayout(presetKey = "A4_3x8"): LabelLayout {
  const preset = FORMAT_PRESETS.find((p) => p.key === presetKey) ?? FORMAT_PRESETS[0];
  const big = preset.format.labelHeightMm >= 80;
  return {
    format: { ...preset.format },
    fields: { name: true, price: true, basePrice: true, unit: true, articleNumber: true, barcode: true, qrCode: false, promotion: true, logo: false, validity: true },
    qrContent: "ARTICLE_NUMBER",
    style: { nameFontSize: big ? 18 : 9, priceFontSize: big ? 72 : 26, accentColor: "#B4643C", border: true, paddingMm: big ? 6 : 2.5 },
  };
}

// ─────────────────────────────────────────────────────────────
// Etiketteninhalt
// ─────────────────────────────────────────────────────────────

export const labelDataSchema = z.object({
  productId: z.string(),
  articleNumber: z.string(),
  name: z.string(),
  gtin: z.string().nullable(),
  unitLabel: z.string(),
  grossPrice: z.string(),
  /** z. B. "1 kg = 0,32 €" */
  basePriceText: z.string().nullable(),
  isPromotion: z.boolean(),
  validFrom: z.string().nullable(),
  validTo: z.string().nullable(),
  priceListName: z.string().nullable(),
});
export type LabelData = z.infer<typeof labelDataSchema>;

// ─────────────────────────────────────────────────────────────
// Layout-Berechnung
// ─────────────────────────────────────────────────────────────

export type FontName = "Helvetica" | "Helvetica-Bold";
export type LabelElement =
  | { type: "rect"; x: number; y: number; w: number; h: number; fill?: string; stroke?: string; radius?: number }
  | { type: "text"; x: number; baseline: number; text: string; font: FontName; sizePt: number; color: string; anchor: "start" | "end" | "middle" }
  | { type: "bars"; x: number; y: number; h: number; moduleMm: number; bars: { start: number; width: number }[] }
  | { type: "qr"; x: number; y: number; size: number; modules: boolean[][] }
  | { type: "image"; x: number; y: number; w: number; h: number };

export const PT_TO_MM = 25.4 / 72;
const ASCENT = 0.718; // Helvetica Versalhöhe/Oberlänge in em
const DESCENT = 0.207;

export function textWidthMm(text: string, font: FontName, sizePt: number): number {
  const table = FONT_WIDTHS[font];
  let units = 0;
  for (const ch of text) units += table[ch] ?? 556;
  return (units / 1000) * sizePt * PT_TO_MM;
}

/** Bricht Text in höchstens maxLines Zeilen um; der Rest wird mit „…“ gekürzt. */
export function wrapText(text: string, font: FontName, sizePt: number, maxWidthMm: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (let i = 0; i < words.length; i++) {
    const candidate = current ? `${current} ${words[i]}` : words[i];
    if (textWidthMm(candidate, font, sizePt) <= maxWidthMm || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length === maxLines) {
        current = "";
        lines[maxLines - 1] = ellipsize(lines[maxLines - 1] + " " + words.slice(i).join(" "), font, sizePt, maxWidthMm);
        return lines;
      }
    }
  }
  if (current) lines.push(current);
  return lines.map((l) => (textWidthMm(l, font, sizePt) > maxWidthMm ? ellipsize(l, font, sizePt, maxWidthMm) : l));
}

function ellipsize(text: string, font: FontName, sizePt: number, maxWidthMm: number): string {
  if (textWidthMm(text, font, sizePt) <= maxWidthMm) return text;
  let t = text;
  while (t.length > 1 && textWidthMm(t + "…", font, sizePt) > maxWidthMm) t = t.slice(0, -1);
  return t.trimEnd() + "…";
}

export function formatPriceText(gross: string): string {
  const [i, f = ""] = Number(gross).toFixed(2).split(".");
  return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${f}`;
}

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" }).format(new Date(iso));
}

export function qrModules(text: string): boolean[][] {
  const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
  const size = qr.modules.size;
  const rows: boolean[][] = [];
  for (let r = 0; r < size; r++) {
    const row: boolean[] = [];
    for (let c = 0; c < size; c++) row.push(Boolean(qr.modules.get(r, c)));
    rows.push(row);
  }
  return rows;
}

const INK = "#1F2328";
const MUTED = "#5B6068";

/**
 * Berechnet die Elemente eines Etiketts (Koordinaten in mm, Ursprung oben links).
 * Aufbau: oben Logo und Aktionskennzeichen, darunter Bezeichnung; unten links Preis,
 * Einheit/Grundpreis und Artikelnummer; unten rechts Barcode bzw. QR-Code.
 */
export function layoutLabel(layout: LabelLayout, data: LabelData, options: { hasLogo?: boolean; logoAspect?: number } = {}): LabelElement[] {
  const { labelWidthMm: w, labelHeightMm: h } = layout.format;
  const { fields, style } = layout;
  const p = style.paddingMm;
  const innerW = w - 2 * p;
  const innerH = h - 2 * p;
  const els: LabelElement[] = [];
  const scale = Math.min(w / 70, h / 37); // Bezugsgröße 70 × 37 mm
  const small = Math.max(5, Math.min(style.nameFontSize * 0.75, 7 * scale));

  if (style.border) els.push({ type: "rect", x: 0.3, y: 0.3, w: w - 0.6, h: h - 0.6, stroke: "#9AA0A6" });

  // Kopfzeile: Logo links, Aktion rechts
  let top = p;
  const headerH = Math.min(innerH * 0.18, 7 * scale);
  const promo = fields.promotion && data.isPromotion;
  if ((fields.logo && options.hasLogo) || promo) {
    if (fields.logo && options.hasLogo) {
      const aspect = options.logoAspect && options.logoAspect > 0 ? options.logoAspect : 3;
      els.push({ type: "image", x: p, y: top, w: Math.min(headerH * aspect, innerW * 0.45), h: headerH });
    }
    if (promo) {
      const size = headerH / PT_TO_MM * 0.62;
      const tw = textWidthMm("AKTION", "Helvetica-Bold", size) + 3 * Math.max(scale, 0.6);
      els.push({ type: "rect", x: p + innerW - tw, y: top, w: tw, h: headerH, fill: style.accentColor, radius: 0.8 });
      els.push({ type: "text", x: p + innerW - tw / 2, baseline: top + headerH / 2 + (size * PT_TO_MM * ASCENT) / 2, text: "AKTION", font: "Helvetica-Bold", sizePt: size, color: "#FFFFFF", anchor: "middle" });
    }
    top += headerH + 1 * scale;
  }

  // Bezeichnung
  if (fields.name) {
    const lines = wrapText(data.name, "Helvetica-Bold", style.nameFontSize, innerW, 2);
    const lh = style.nameFontSize * PT_TO_MM * 1.15;
    lines.forEach((line, i) => {
      els.push({ type: "text", x: p, baseline: top + lh * i + style.nameFontSize * PT_TO_MM * ASCENT, text: line, font: "Helvetica-Bold", sizePt: style.nameFontSize, color: INK, anchor: "start" });
    });
    top += lh * lines.length + 0.8 * scale;
  }

  // Code unten rechts
  const bottom = p + innerH;
  let codeW = 0;
  if (fields.barcode) {
    const enc = encodeGtin(data.gtin);
    if (enc) {
      const modules = enc.bits.length + 14; // Ruhezonen
      const width = Math.min(innerW * 0.46, 38 * Math.min(scale, 1.6));
      const moduleMm = width / modules;
      const digitsPt = Math.max(4.5, moduleMm * 7 / PT_TO_MM);
      const digitsH = digitsPt * PT_TO_MM;
      const barH = Math.max(4, Math.min(bottom - top - digitsH - 0.5, innerH * 0.42));
      const y = bottom - digitsH - barH - 0.3;
      els.push({ type: "bars", x: p + innerW - width + 7 * moduleMm, y, h: barH, moduleMm, bars: bitsToBars(enc.bits) });
      els.push({ type: "text", x: p + innerW - width / 2, baseline: bottom - 0.2, text: enc.text, font: "Helvetica", sizePt: digitsPt, color: INK, anchor: "middle" });
      codeW = width;
    }
  }
  if (fields.qrCode && codeW === 0) {
    const content = layout.qrContent === "GTIN" ? data.gtin ?? data.articleNumber : data.articleNumber;
    const size = Math.min(innerW * 0.32, bottom - top, innerH * 0.55);
    if (size >= 6) {
      els.push({ type: "qr", x: p + innerW - size, y: bottom - size, size, modules: qrModules(content) });
      codeW = size;
    }
  }
  const leftW = innerW - (codeW ? codeW + 1.5 * scale : 0);

  // Unten links, von unten nach oben: Artikelnummer/Gültigkeit, Einheit/Grundpreis, Preis
  let y = bottom;
  const footer: { text: string; color: string }[] = [];
  if (fields.articleNumber) footer.push({ text: `Art.-Nr. ${data.articleNumber}`, color: MUTED });
  if (fields.validity && data.isPromotion && data.validTo) {
    footer.push({ text: `Aktion gültig bis ${formatDate(new Date(new Date(data.validTo).getTime() - 1).toISOString())}`, color: promo ? style.accentColor : MUTED });
  }
  for (const line of footer) {
    const text = ellipsize(line.text, "Helvetica", small, leftW);
    els.push({ type: "text", x: p, baseline: y - small * PT_TO_MM * DESCENT, text, font: "Helvetica", sizePt: small, color: line.color, anchor: "start" });
    y -= small * PT_TO_MM * 1.2;
  }
  const unitParts: string[] = [];
  if (fields.unit) unitParts.push(`je ${data.unitLabel}`);
  if (fields.basePrice && data.basePriceText) unitParts.push(data.basePriceText);
  if (unitParts.length) {
    const text = ellipsize(unitParts.join(" · "), "Helvetica", small, leftW);
    els.push({ type: "text", x: p, baseline: y - small * PT_TO_MM * DESCENT, text, font: "Helvetica", sizePt: small, color: INK, anchor: "start" });
    y -= small * PT_TO_MM * 1.25;
  }
  if (fields.price) {
    const priceText = formatPriceText(data.grossPrice);
    const euroRatio = 0.45;
    // Schriftgröße so wählen, dass der Preis in Breite und verbleibende Höhe passt
    let size = style.priceFontSize;
    const fits = (s: number) =>
      textWidthMm(priceText, "Helvetica-Bold", s) + textWidthMm(" €", "Helvetica-Bold", s * euroRatio) <= leftW && s * PT_TO_MM * (ASCENT + DESCENT) <= y - top;
    while (size > 6 && !fits(size)) size -= 0.5;
    const baseline = y - size * PT_TO_MM * DESCENT;
    const color = promo ? style.accentColor : INK;
    els.push({ type: "text", x: p, baseline, text: priceText, font: "Helvetica-Bold", sizePt: size, color, anchor: "start" });
    els.push({ type: "text", x: p + textWidthMm(priceText, "Helvetica-Bold", size) + 0.6, baseline, text: "€", font: "Helvetica-Bold", sizePt: size * euroRatio, color, anchor: "start" });
  }
  return els;
}

/** Position eines Etiketts auf der Seite (Index 0 … columns × rows − 1). */
export function slotPosition(format: LabelFormat, index: number): { x: number; y: number } {
  const col = index % format.columns;
  const row = Math.floor(index / format.columns) % format.rows;
  return { x: format.marginLeftMm + col * (format.labelWidthMm + format.gapXMm), y: format.marginTopMm + row * (format.labelHeightMm + format.gapYMm) };
}

export function labelsPerPage(format: LabelFormat): number {
  return format.columns * format.rows;
}
