import PDFDocument from "pdfkit";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import type { InventoryContext } from "@/modules/inventory/context";
import { getOrder, type OrderView } from "./orders";

/**
 * Bestellschein als PDF (A4, PDFKit-Standardschrift Helvetica). Für den Versand per E-Mail oder Fax
 * durch den Einkauf; eine direkte Übertragung (E-Mail-Versand, EDI ORDERS) folgt mit Phase 6.
 * Nicht freigegebene Bestellungen tragen den Vermerk „ENTWURF – nicht freigegeben“.
 */

const MM = 72 / 25.4;
const PAGE = { w: 210 * MM, h: 297 * MM, margin: 18 * MM };

const euro = (v: string | number) => Number(v).toLocaleString("de-DE", { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 4 });
const euro2 = (v: string | number) => Number(v).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
const qty = (v: string | number) => Number(v).toLocaleString("de-DE", { maximumFractionDigits: 3 });
const date = (iso: string | null) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("de-DE") : "–");

type Col = { key: string; label: string; width: number; align?: "left" | "right" };
const COLS: Col[] = [
  { key: "pos", label: "Pos.", width: 10 },
  { key: "supplierNo", label: "Ihre Art.-Nr.", width: 26 },
  { key: "articleNo", label: "Unsere Nr.", width: 20 },
  { key: "name", label: "Bezeichnung", width: 56 },
  { key: "qty", label: "Menge", width: 18, align: "right" },
  { key: "unit", label: "Einheit", width: 14 },
  { key: "price", label: "Preis netto", width: 15, align: "right" },
  { key: "value", label: "Betrag", width: 15, align: "right" },
];

export async function renderOrderPdf(o: OrderView, meta: { organizationName: string; storeName: string; storeAddress: string[] }): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: PAGE.margin, info: { Title: `Bestellung ${o.number}`, Producer: "MÜLLER ONE", Creator: "MÜLLER ONE Einkauf" } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const draft = o.status === "DRAFT" || o.status === "PENDING_APPROVAL";
  const left = PAGE.margin;
  const right = PAGE.w - PAGE.margin;

  const watermark = () => {
    if (!draft) return;
    doc.save().rotate(-35, { origin: [PAGE.w / 2, PAGE.h / 2] }).font("Helvetica-Bold").fontSize(48).fillColor("#d0d0d0")
      .text("ENTWURF – nicht freigegeben", 0, PAGE.h / 2 - 24, { width: PAGE.w, align: "center", lineBreak: false }).restore();
  };
  watermark();

  // Kopf: Absender, Empfänger, Belegdaten
  doc.font("Helvetica-Bold").fontSize(14).fillColor("#000").text(meta.organizationName, left, PAGE.margin);
  doc.font("Helvetica").fontSize(9).fillColor("#444").text([meta.storeName, ...meta.storeAddress].join(" · "));
  const s = o.supplier;
  doc.moveDown(2).font("Helvetica").fontSize(10).fillColor("#000").text(s.name, left, 45 * MM).text(`Lieferantennr. ${s.supplierNumber}`);
  if (s.orderEmail || s.email) doc.text(s.orderEmail ?? s.email ?? "");

  const infoX = 120 * MM;
  const info: [string, string][] = [
    ["Bestellnummer", o.number],
    ["Datum", date((o.orderedAt ?? o.approvedAt ?? o.createdAt).slice(0, 10))],
    ["Unsere Kundennr.", s.customerNumber ?? "–"],
    ["Gewünschter Liefertermin", date(o.expectedDeliveryDate)],
    ["Lieferanschrift", `${meta.storeName}, Lagerplatz ${o.deliveryLocationLabel.split(" · ").pop()}`],
  ];
  let y = 45 * MM;
  for (const [k, v] of info) {
    doc.font("Helvetica").fontSize(8).fillColor("#666").text(k, infoX, y, { width: right - infoX });
    doc.font("Helvetica").fontSize(10).fillColor("#000").text(v, infoX, y + 9, { width: right - infoX });
    y += 24;
  }

  y = Math.max(y, 90 * MM);
  doc.font("Helvetica-Bold").fontSize(16).fillColor("#000").text(`Bestellung ${o.number}`, left, y);
  y += 26;
  doc.font("Helvetica").fontSize(10).text("Wir bestellen zu den vereinbarten Konditionen:", left, y);
  y += 20;

  const header = () => {
    let x = left;
    doc.font("Helvetica-Bold").fontSize(8).fillColor("#000");
    for (const c of COLS) {
      doc.text(c.label, x, y, { width: c.width * MM - 4, align: c.align ?? "left", lineBreak: false });
      x += c.width * MM;
    }
    y += 12;
    doc.moveTo(left, y).lineTo(right, y).lineWidth(0.5).strokeColor("#000").stroke();
    y += 4;
  };
  header();

  for (const i of o.items) {
    const priceUnit = (Number(i.unitPrice) * Number(i.orderUnitFactor)).toFixed(4);
    const cells: Record<string, string> = {
      pos: String(i.lineNo),
      supplierNo: i.supplierArticleNumber ?? "–",
      articleNo: i.articleNumber,
      name: i.name + (i.orderUnitFactor !== "1" ? ` (1 ${i.orderUnit} = ${qty(i.orderUnitFactor)} ${i.baseUnit})` : "") + (i.note ? `\n${i.note}` : ""),
      qty: qty(i.orderQuantity),
      unit: i.orderUnit,
      price: euro(priceUnit),
      value: euro2(i.value),
    };
    doc.font("Helvetica").fontSize(8.5);
    const h = Math.max(...COLS.map((c) => doc.heightOfString(cells[c.key], { width: c.width * MM - 4 })));
    if (y + h > PAGE.h - PAGE.margin - 60) {
      doc.addPage();
      watermark();
      y = PAGE.margin;
      header();
    }
    let x = left;
    for (const c of COLS) {
      doc.fillColor("#000").text(cells[c.key], x, y, { width: c.width * MM - 4, align: c.align ?? "left" });
      x += c.width * MM;
    }
    y += h + 5;
  }
  doc.moveTo(left, y).lineTo(right, y).lineWidth(0.5).stroke();
  y += 6;
  doc.font("Helvetica-Bold").fontSize(10).text(`Bestellwert netto: ${euro2(o.totals.value)}`, left, y, { width: right - left, align: "right" });
  y += 24;
  doc.font("Helvetica").fontSize(9).fillColor("#000");
  const notes = [
    s.paymentTerms ? `Zahlungsbedingungen: ${s.paymentTerms}` : null,
    o.note ? `Hinweis: ${o.note}` : null,
    "Bitte bestätigen Sie die Bestellung mit Liefertermin und geben Sie auf Lieferschein und Rechnung unsere Bestellnummer an.",
    "Alle Preise netto zuzüglich der gesetzlichen Umsatzsteuer.",
  ].filter((x): x is string => Boolean(x));
  for (const n of notes) {
    if (y > PAGE.h - PAGE.margin - 30) {
      doc.addPage();
      watermark();
      y = PAGE.margin;
    }
    doc.text(n, left, y, { width: right - left });
    y = doc.y + 4;
  }
  doc.end();
  return done;
}

export async function orderPdf(ctx: InventoryContext, id: string): Promise<{ pdf: Buffer; fileName: string }> {
  requirePermission(ctx, "purchase.read");
  const o = await getOrder(ctx, id);
  const [org, loc] = await Promise.all([
    db.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } }),
    db.warehouseLocation.findUniqueOrThrow({ where: { id: o.deliveryLocationId }, include: { warehouse: { include: { store: true } } } }),
  ]);
  const st = loc.warehouse.store;
  const address = [st.street, [st.postalCode, st.city].filter(Boolean).join(" ")].filter((x): x is string => Boolean(x && x.trim()));
  const pdf = await renderOrderPdf(o, { organizationName: org.name, storeName: st.name, storeAddress: address });
  return { pdf, fileName: `Bestellung-${o.number}.pdf` };
}
