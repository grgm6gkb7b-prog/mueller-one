import PDFDocument from "pdfkit";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { ValidationError } from "@/server/errors";
import type { InventoryContext } from "@/modules/inventory/context";
import { effectiveUnitPrice } from "./calc";
import { DOCUMENT_TYPES, FULFILLMENT_LABELS, type DocumentType } from "./labels";
import { getSalesOrder, type SalesOrderView } from "./orders";

/**
 * Belege zum Kundenauftrag als PDF (A4, Helvetica):
 * - Angebot (mit Gültigkeit) bzw. Auftragsbestätigung: Positionen mit Bruttopreisen, Rabatt und
 *   Umsatzsteuer je Steuersatz.
 * - Kommissionier- und Abholschein: offene Mengen mit Lagerplätzen der Reservierungen, ohne Preise,
 *   mit Unterschriftsfeld für die Übergabe.
 * Kein Rechnungsbeleg: Bezahlt wird an der Kasse über die Auftragsnummer (Kasse, Entscheidung E1).
 */

const MM = 72 / 25.4;
const PAGE = { w: 210 * MM, h: 297 * MM, margin: 18 * MM };
const euro = (v: string | number) => Number(v).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
const qty = (v: string | number) => Number(v).toLocaleString("de-DE", { maximumFractionDigits: 3 });
const date = (iso: string | null) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("de-DE") : "–");

type Col = { key: string; label: string; width: number; align?: "left" | "right" };
const PRICE_COLS: Col[] = [
  { key: "pos", label: "Pos.", width: 10 },
  { key: "articleNo", label: "Art.-Nr.", width: 22 },
  { key: "name", label: "Bezeichnung", width: 64 },
  { key: "qty", label: "Menge", width: 20, align: "right" },
  { key: "price", label: "Einzelpreis", width: 20, align: "right" },
  { key: "discount", label: "Rabatt", width: 14, align: "right" },
  { key: "value", label: "Betrag", width: 24, align: "right" },
];
const PICK_COLS: Col[] = [
  { key: "pos", label: "Pos.", width: 10 },
  { key: "articleNo", label: "Art.-Nr.", width: 22 },
  { key: "name", label: "Bezeichnung", width: 70 },
  { key: "qty", label: "Offen", width: 22, align: "right" },
  { key: "locations", label: "Lagerplatz (reserviert)", width: 34 },
  { key: "check", label: "Erledigt", width: 16 },
];

export async function renderSalesPdf(o: SalesOrderView, type: DocumentType, meta: { organizationName: string }): Promise<Buffer> {
  const title = `${DOCUMENT_TYPES[type]} ${o.number}`;
  const doc = new PDFDocument({ size: "A4", margin: PAGE.margin, info: { Title: title, Producer: "MÜLLER ONE", Creator: "MÜLLER ONE Kundenaufträge" } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const left = PAGE.margin;
  const right = PAGE.w - PAGE.margin;

  // Kopf: Markt, Kunde, Belegdaten
  doc.font("Helvetica-Bold").fontSize(14).fillColor("#000").text(meta.organizationName, left, PAGE.margin);
  doc.font("Helvetica").fontSize(9).fillColor("#444").text([o.store.name, ...o.store.addressLines].join(" · "));
  const c = o.customer;
  const recipient = [c.name, c.contactPerson ? `z. Hd. ${c.contactPerson}` : null, ...(o.fulfillment === "DELIVERY" && o.deliveryAddress ? o.deliveryAddress.split("\n") : c.addressLines)].filter((x): x is string => Boolean(x));
  doc.font("Helvetica").fontSize(10).fillColor("#000").text(recipient.join("\n"), left, 45 * MM, { width: 85 * MM });

  const infoX = 120 * MM;
  const info: [string, string][] = [
    [type === "quote" ? "Angebotsnummer" : "Auftragsnummer", o.number],
    ["Datum", date((type === "quote" ? o.createdAt : o.confirmedAt ?? o.createdAt).slice(0, 10))],
    ["Kundennummer", c.customerNumber],
    ...(o.customerReference ? ([["Ihr Zeichen / Projekt", o.customerReference]] as [string, string][]) : []),
    ...(type === "quote" ? ([["Gültig bis", date(o.quoteValidUntil)]] as [string, string][]) : ([[o.fulfillment === "DELIVERY" ? "Liefertermin" : "Abholtermin", date(o.requestedDate)]] as [string, string][])),
    ["Übergabe", FULFILLMENT_LABELS[o.fulfillment]],
  ];
  let y = 45 * MM;
  for (const [k, v] of info) {
    doc.font("Helvetica").fontSize(8).fillColor("#666").text(k, infoX, y, { width: right - infoX });
    doc.font("Helvetica").fontSize(10).fillColor("#000").text(v, infoX, y + 9, { width: right - infoX });
    y += 22;
  }
  y = Math.max(y, 95 * MM);
  doc.font("Helvetica-Bold").fontSize(16).fillColor("#000").text(title, left, y);
  y += 26;
  const intro =
    type === "quote"
      ? "Vielen Dank für Ihre Anfrage. Wir bieten Ihnen freibleibend an:"
      : type === "confirmation"
        ? "Vielen Dank für Ihren Auftrag. Wir bestätigen:"
        : `Bitte die offenen Mengen kommissionieren und bei der ${o.fulfillment === "DELIVERY" ? "Lieferung" : "Abholung"} gegenzeichnen lassen.`;
  doc.font("Helvetica").fontSize(10).text(intro, left, y);
  y += 20;

  const cols = type === "pickup" ? PICK_COLS : PRICE_COLS;
  const header = () => {
    let x = left;
    doc.font("Helvetica-Bold").fontSize(8).fillColor("#000");
    for (const col of cols) {
      doc.text(col.label, x, y, { width: col.width * MM - 4, align: col.align ?? "left", lineBreak: false });
      x += col.width * MM;
    }
    y += 12;
    doc.moveTo(left, y).lineTo(right, y).lineWidth(0.5).strokeColor("#000").stroke();
    y += 4;
  };
  header();
  const items = type === "pickup" ? o.items.filter((i) => Number(i.open) > 0) : o.items;
  for (const i of items) {
    const cells: Record<string, string> =
      type === "pickup"
        ? {
            pos: String(i.lineNo),
            articleNo: i.articleNumber,
            name: i.name + (i.note ? `\n${i.note}` : ""),
            qty: `${qty(i.open)} ${i.unit}`,
            locations: i.reservations.length ? i.reservations.map((r) => `${r.locationCode}: ${qty(r.quantity)}`).join("\n") : Number(i.shortfall) > 0 ? "nicht reserviert" : "–",
            check: "[   ]",
          }
        : {
            pos: String(i.lineNo),
            articleNo: i.articleNumber,
            name: i.name + (i.note ? `\n${i.note}` : ""),
            qty: `${qty(i.quantity)} ${i.unit}`,
            price: euro(i.unitPrice),
            discount: Number(i.discountPercent) > 0 ? `${qty(i.discountPercent)} %` : "",
            value: euro(i.gross),
          };
    doc.font("Helvetica").fontSize(8.5);
    const h = Math.max(...cols.map((col) => doc.heightOfString(cells[col.key], { width: col.width * MM - 4 })));
    if (y + h > PAGE.h - PAGE.margin - 70) {
      doc.addPage();
      y = PAGE.margin;
      header();
    }
    let x = left;
    for (const col of cols) {
      doc.fillColor("#000").text(cells[col.key], x, y, { width: col.width * MM - 4, align: col.align ?? "left" });
      x += col.width * MM;
    }
    y += h + 5;
    if (type !== "pickup" && Number(i.discountPercent) > 0) {
      doc.fontSize(7.5).fillColor("#666").text(`Preis nach Rabatt ${euro(effectiveUnitPrice(i.unitPrice, i.discountPercent))} je ${i.unit}`, left + 32 * MM, y - 3, { width: 100 * MM });
      y += 8;
    }
  }
  doc.moveTo(left, y).lineTo(right, y).lineWidth(0.5).strokeColor("#000").stroke();
  y += 6;

  if (type !== "pickup") {
    const t = o.totals;
    const rows: [string, string, boolean][] = [
      ...(Number(t.discount) > 0 ? ([["enthaltener Rabatt", euro(t.discount), false]] as [string, string, boolean][]) : []),
      ...t.groups.map((g) => [`Netto zu ${qty(g.ratePercent)} % USt`, euro(g.net), false] as [string, string, boolean]),
      ...t.groups.map((g) => [`Umsatzsteuer ${qty(g.ratePercent)} %`, euro(g.tax), false] as [string, string, boolean]),
      ["Gesamtbetrag brutto", euro(t.gross), true],
    ];
    for (const [label, value, bold] of rows) {
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(bold ? 11 : 9).fillColor("#000");
      doc.text(label, right - 90 * MM, y, { width: 60 * MM, align: "right" });
      doc.text(value, right - 30 * MM, y, { width: 30 * MM, align: "right" });
      y += bold ? 16 : 12;
    }
    y += 10;
  } else {
    y += 30;
    if (y > PAGE.h - PAGE.margin - 40) {
      doc.addPage();
      y = PAGE.margin + 20;
    }
    doc.moveTo(left, y).lineTo(left + 70 * MM, y).moveTo(right - 70 * MM, y).lineTo(right, y).lineWidth(0.5).stroke();
    doc.font("Helvetica").fontSize(8).fillColor("#444").text("Datum, Ausgabe durch", left, y + 3).text("Ware vollständig erhalten (Unterschrift Kunde)", right - 70 * MM, y + 3, { width: 70 * MM });
    y += 24;
  }
  const notes = [
    o.note ? `Hinweis: ${o.note}` : null,
    type === "quote" ? `Dieses Angebot ist gültig bis ${date(o.quoteValidUntil)}. Preise inklusive der gesetzlichen Umsatzsteuer.` : null,
    type === "confirmation" ? `Die Ware wird für Sie reserviert. Wir informieren Sie, sobald sie ${o.fulfillment === "DELIVERY" ? "geliefert werden kann" : "zur Abholung bereitliegt"}. Bezahlung bei ${o.fulfillment === "DELIVERY" ? "Lieferung bzw. laut Vereinbarung" : "Abholung an der Kasse"}.` : null,
  ].filter((x): x is string => Boolean(x));
  doc.font("Helvetica").fontSize(9).fillColor("#000");
  for (const n of notes) {
    if (y > PAGE.h - PAGE.margin - 30) {
      doc.addPage();
      y = PAGE.margin;
    }
    doc.text(n, left, y, { width: right - left });
    y = doc.y + 4;
  }
  doc.end();
  return done;
}

export async function salesOrderPdf(ctx: InventoryContext, id: string, rawType: string | null): Promise<{ pdf: Buffer; fileName: string }> {
  requirePermission(ctx, "order.read");
  const o = await getSalesOrder(ctx, id);
  const type = (rawType ?? (o.status === "QUOTE" ? "quote" : "confirmation")) as DocumentType;
  if (!(type in DOCUMENT_TYPES)) throw new ValidationError("Unbekannte Belegart.", { type: ["Erlaubt: quote, confirmation, pickup."] });
  if (type === "confirmation" && (o.status === "QUOTE" || o.status === "DRAFT")) throw new ValidationError("Eine Auftragsbestätigung gibt es erst nach der Bestätigung des Auftrags.", { type: ["Auftrag ist nicht bestätigt."] });
  if (type === "pickup" && !["CONFIRMED", "READY", "PARTIALLY_DELIVERED"].includes(o.status)) throw new ValidationError("Ein Abholschein ist nur für offene, bestätigte Aufträge möglich.", { type: ["Auftrag ist nicht offen."] });
  const org = await db.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
  const pdf = await renderSalesPdf(o, type, { organizationName: org.name });
  const prefix = { quote: "Angebot", confirmation: "Auftragsbestaetigung", pickup: "Abholschein" }[type];
  return { pdf, fileName: `${prefix}-${o.number}.pdf` };
}
