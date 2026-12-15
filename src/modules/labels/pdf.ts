import PDFDocument from "pdfkit";
import { labelsPerPage, layoutLabel, PT_TO_MM, slotPosition, type LabelData, type LabelLayout } from "./layout";

/**
 * PDF-Erzeugung für Etiketten (PDFKit, Standardschrift Helvetica). Die Positionen stammen
 * aus layoutLabel() und sind damit identisch mit der Vorschau im Label Studio.
 */
const MM = 72 / 25.4; // mm → pt

export type PdfLabel = { data: LabelData; quantity: number };
export type PdfLogo = { bytes: Buffer; width: number; height: number } | null;

/** Liest Breite/Höhe aus PNG- oder JPEG-Dateien (für das Seitenverhältnis des Logos). */
export function imageSize(bytes: Buffer): { width: number; height: number; mime: "image/png" | "image/jpeg" } | null {
  if (bytes.length > 24 && bytes.readUInt32BE(0) === 0x89504e47) {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), mime: "image/png" };
  }
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) return null;
      const marker = bytes[i + 1];
      const len = bytes.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7), mime: "image/jpeg" };
      }
      i += 2 + len;
    }
  }
  return null;
}

export async function renderLabelsPdf(layout: LabelLayout, labels: PdfLabel[], logo: PdfLogo = null, meta: { title?: string } = {}): Promise<Buffer> {
  const { format } = layout;
  const doc = new PDFDocument({
    size: [format.pageWidthMm * MM, format.pageHeightMm * MM],
    margin: 0,
    autoFirstPage: false,
    info: { Title: meta.title ?? "Etiketten", Producer: "MÜLLER ONE Preisschilder", Creator: "MÜLLER ONE" },
  });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const perPage = labelsPerPage(format);
  const flat = labels.flatMap((l) => Array.from({ length: l.quantity }, () => l.data));
  if (flat.length === 0) doc.addPage();
  flat.forEach((data, index) => {
    const slot = index % perPage;
    if (slot === 0) doc.addPage();
    const origin = slotPosition(format, slot);
    const elements = layoutLabel(layout, data, { hasLogo: Boolean(logo), logoAspect: logo ? logo.width / logo.height : undefined });
    const X = (mmX: number) => (origin.x + mmX) * MM;
    const Y = (mmY: number) => (origin.y + mmY) * MM;
    for (const el of elements) {
      switch (el.type) {
        case "rect":
          if (el.radius) doc.roundedRect(X(el.x), Y(el.y), el.w * MM, el.h * MM, el.radius * MM);
          else doc.rect(X(el.x), Y(el.y), el.w * MM, el.h * MM);
          if (el.fill) doc.fillColor(el.fill).fill();
          else doc.lineWidth(0.4).strokeColor(el.stroke ?? "#000000").stroke();
          break;
        case "text": {
          doc.font(el.font).fontSize(el.sizePt).fillColor(el.color);
          const width = doc.widthOfString(el.text);
          const x = el.anchor === "end" ? X(el.x) - width : el.anchor === "middle" ? X(el.x) - width / 2 : X(el.x);
          doc.text(el.text, x, Y(el.baseline), { lineBreak: false, baseline: "alphabetic" });
          break;
        }
        case "bars":
          doc.fillColor("#000000");
          for (const b of el.bars) doc.rect(X(el.x + b.start * el.moduleMm), Y(el.y), b.width * el.moduleMm * MM, el.h * MM).fill();
          break;
        case "qr": {
          const n = el.modules.length;
          const cell = el.size / n;
          doc.fillColor("#000000");
          el.modules.forEach((row, r) => row.forEach((on, c) => on && doc.rect(X(el.x + c * cell), Y(el.y + r * cell), cell * MM + 0.05, cell * MM + 0.05).fill()));
          break;
        }
        case "image":
          if (logo) doc.image(logo.bytes, X(el.x), Y(el.y), { fit: [el.w * MM, el.h * MM] });
          break;
      }
    }
  });
  doc.end();
  return done;
}

export { PT_TO_MM };
