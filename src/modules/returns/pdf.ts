import PDFDocument from "pdfkit";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { ValidationError } from "@/server/errors";
import type { InventoryContext } from "@/modules/inventory/context";
import { getCustomerReturn, type CustomerReturnView } from "./customer";
import { RETURN_CONDITION_LABELS, RETURN_REASON_LABELS, SUPPLIER_BUCKET_LABELS } from "./labels";
import { getSupplierReturn, type SupplierReturnView } from "./supplier";

/**
 * Belege zu Retouren als PDF (A4, Helvetica):
 * - Retourenbeleg (Kundenretoure): zurückgenommene Ware mit Grund, Zustand und Erstattungsbetrag
 *   (brutto), Unterschriftsfelder. Ausgezahlt bzw. gutgeschrieben wird an der Kasse über die Retourennummer.
 * - Rücksendeschein (Lieferantenretoure): Ware mit Lieferanten-Artikelnummer, Grund, Menge und
 *   erwarteter Gutschrift (netto) als Begleitpapier für die Sendung.
 */

const MM = 72 / 25.4;
const PAGE = { w: 210 * MM, h: 297 * MM, margin: 18 * MM };
const euro = (v: string | number) => Number(v).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
const qty = (v: string | number) => Number(v).toLocaleString("de-DE", { maximumFractionDigits: 3 });
const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("de-DE", { timeZone: "Europe/Berlin" }) : "–");

type Col = { key: string; label: string; width: number; align?: "left" | "right" };
type Doc = {
  title: string;
  sender: string[];
  recipient: string[];
  info: [string, string][];
  intro: string;
  cols: Col[];
  rows: Record<string, string>[];
  totals: [string, string, boolean][];
  notes: string[];
  signatures: [string, string];
};

function render(d: Doc, organizationName: string): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: PAGE.margin, info: { Title: d.title, Producer: "MÜLLER ONE", Creator: "MÜLLER ONE Retouren" } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const left = PAGE.margin;
  const right = PAGE.w - PAGE.margin;
  doc.font("Helvetica-Bold").fontSize(14).fillColor("#000").text(organizationName, left, PAGE.margin);
  doc.font("Helvetica").fontSize(9).fillColor("#444").text(d.sender.join(" · "));
  doc.font("Helvetica").fontSize(10).fillColor("#000").text(d.recipient.join("\n"), left, 45 * MM, { width: 85 * MM });
  const infoX = 120 * MM;
  let y = 45 * MM;
  for (const [k, v] of d.info) {
    doc.font("Helvetica").fontSize(8).fillColor("#666").text(k, infoX, y, { width: right - infoX });
    doc.font("Helvetica").fontSize(10).fillColor("#000").text(v, infoX, y + 9, { width: right - infoX });
    y += 22;
  }
  y = Math.max(y, 95 * MM);
  doc.font("Helvetica-Bold").fontSize(16).fillColor("#000").text(d.title, left, y);
  y += 26;
  doc.font("Helvetica").fontSize(10).text(d.intro, left, y, { width: right - left });
  y = doc.y + 10;
  const header = () => {
    let x = left;
    doc.font("Helvetica-Bold").fontSize(8).fillColor("#000");
    for (const col of d.cols) {
      doc.text(col.label, x, y, { width: col.width * MM - 4, align: col.align ?? "left", lineBreak: false });
      x += col.width * MM;
    }
    y += 12;
    doc.moveTo(left, y).lineTo(right, y).lineWidth(0.5).strokeColor("#000").stroke();
    y += 4;
  };
  header();
  for (const cells of d.rows) {
    doc.font("Helvetica").fontSize(8.5);
    const h = Math.max(...d.cols.map((col) => doc.heightOfString(cells[col.key] ?? "", { width: col.width * MM - 4 })));
    if (y + h > PAGE.h - PAGE.margin - 70) {
      doc.addPage();
      y = PAGE.margin;
      header();
    }
    let x = left;
    for (const col of d.cols) {
      doc.fillColor("#000").text(cells[col.key] ?? "", x, y, { width: col.width * MM - 4, align: col.align ?? "left" });
      x += col.width * MM;
    }
    y += h + 5;
  }
  doc.moveTo(left, y).lineTo(right, y).lineWidth(0.5).strokeColor("#000").stroke();
  y += 6;
  for (const [label, value, bold] of d.totals) {
    doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(bold ? 11 : 9).fillColor("#000");
    doc.text(label, right - 100 * MM, y, { width: 70 * MM, align: "right" });
    doc.text(value, right - 30 * MM, y, { width: 30 * MM, align: "right" });
    y += bold ? 16 : 12;
  }
  y += 30;
  if (y > PAGE.h - PAGE.margin - 60) {
    doc.addPage();
    y = PAGE.margin + 20;
  }
  doc.moveTo(left, y).lineTo(left + 70 * MM, y).moveTo(right - 70 * MM, y).lineTo(right, y).lineWidth(0.5).stroke();
  doc.font("Helvetica").fontSize(8).fillColor("#444").text(d.signatures[0], left, y + 3, { width: 70 * MM }).text(d.signatures[1], right - 70 * MM, y + 3, { width: 70 * MM });
  y += 24;
  doc.font("Helvetica").fontSize(9).fillColor("#000");
  for (const n of d.notes) {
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

function customerDoc(r: CustomerReturnView): Doc {
  return {
    title: `Retourenbeleg ${r.number}`,
    sender: [r.store.name, ...r.store.addressLines],
    recipient: r.customer ? [r.customer.name, ...r.customer.addressLines] : [r.customerName ?? "Laufkundschaft"],
    info: [
      ["Belegnummer", r.number],
      ["Datum", date(r.postedAt ?? r.createdAt)],
      ...(r.customer ? ([["Kundennummer", r.customer.customerNumber]] as [string, string][]) : []),
      ...(r.order ? ([["Kundenauftrag", r.order.number]] as [string, string][]) : []),
      ["Status", r.status === "POSTED" ? "gebucht" : r.status === "DRAFT" ? "Entwurf (noch nicht gebucht)" : "verworfen"],
    ],
    intro: "Folgende Ware haben wir zurückgenommen:",
    cols: [
      { key: "pos", label: "Pos.", width: 10 },
      { key: "articleNo", label: "Art.-Nr.", width: 22 },
      { key: "name", label: "Bezeichnung", width: 50 },
      { key: "reason", label: "Grund / Zustand", width: 36 },
      { key: "qty", label: "Menge", width: 18, align: "right" },
      { key: "price", label: "Einzelpreis", width: 18, align: "right" },
      { key: "value", label: "Betrag", width: 20, align: "right" },
    ],
    rows: r.items.map((i) => ({
      pos: String(i.lineNo),
      articleNo: i.articleNumber,
      name: i.name + (i.note ? `\n${i.note}` : ""),
      reason: `${RETURN_REASON_LABELS[i.reason]}\n${RETURN_CONDITION_LABELS[i.condition]}`,
      qty: `${qty(i.quantity)} ${i.unit}`,
      price: euro(i.unitPrice),
      value: euro(i.value),
    })),
    totals: [["Erstattungsbetrag brutto", euro(r.total), true]],
    notes: [r.note ? `Hinweis: ${r.note}` : null, "Die Erstattung erfolgt an der Kasse gegen Vorlage dieses Belegs. Beträge inklusive der gesetzlichen Umsatzsteuer."].filter((x): x is string => Boolean(x)),
    signatures: ["Datum, Rücknahme durch", "Unterschrift Kunde"],
  };
}

function supplierDoc(r: SupplierReturnView, storeLine: string[]): Doc {
  return {
    title: `Rücksendeschein ${r.number}`,
    sender: storeLine,
    recipient: [r.supplier.name, ...r.supplier.addressLines],
    info: [
      ["Belegnummer", r.number],
      ["Datum", date(r.shippedAt ?? r.createdAt)],
      ["Lieferantennummer", r.supplier.supplierNumber],
      ...(r.rmaNumber ? ([["Ihre Rücksendenummer (RMA)", r.rmaNumber]] as [string, string][]) : []),
      ...(r.receipt ? ([["Lieferschein", `${r.receipt.deliveryNoteNumber} (${r.receipt.number})`]] as [string, string][]) : []),
    ],
    intro: "Wir senden Ihnen folgende Ware zurück und bitten um Gutschrift:",
    cols: [
      { key: "pos", label: "Pos.", width: 10 },
      { key: "articleNo", label: "Art.-Nr. / Ihre Nr.", width: 30 },
      { key: "name", label: "Bezeichnung", width: 50 },
      { key: "reason", label: "Grund", width: 26 },
      { key: "qty", label: "Menge", width: 18, align: "right" },
      { key: "price", label: "EK netto", width: 18, align: "right" },
      { key: "value", label: "Betrag", width: 22, align: "right" },
    ],
    rows: r.items.map((i) => ({
      pos: String(i.lineNo),
      articleNo: i.articleNumber + (i.supplierArticleNumber ? `\n${i.supplierArticleNumber}` : ""),
      name: i.name + (i.note ? `\n${i.note}` : ""),
      reason: RETURN_REASON_LABELS[i.reason] + (i.bucket !== "UNRESTRICTED" ? `\n(${SUPPLIER_BUCKET_LABELS[i.bucket]})` : ""),
      qty: `${qty(i.quantity)} ${i.unit}`,
      price: euro(i.unitPrice),
      value: euro(i.value),
    })),
    totals: [["Erwartete Gutschrift netto", euro(r.expectedCredit), true]],
    notes: [r.note ? `Hinweis: ${r.note}` : null, "Bitte geben Sie bei der Gutschrift unsere Belegnummer an."].filter((x): x is string => Boolean(x)),
    signatures: ["Datum, versendet durch", "Ware übernommen (Spedition / Fahrer)"],
  };
}

export async function returnPdf(ctx: InventoryContext, kind: "customer" | "supplier", id: string): Promise<{ pdf: Buffer; fileName: string }> {
  requirePermission(ctx, "return.read");
  const org = await db.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
  if (kind === "customer") {
    const r = await getCustomerReturn(ctx, id);
    if (!r.items.length) throw new ValidationError("Die Retoure hat keine Positionen.", { _form: ["Keine Positionen."] });
    return { pdf: await render(customerDoc(r), org.name), fileName: `Retourenbeleg-${r.number}.pdf` };
  }
  const r = await getSupplierReturn(ctx, id);
  if (!r.items.length) throw new ValidationError("Die Rücksendung hat keine Positionen.", { _form: ["Keine Positionen."] });
  const loc = await db.warehouseLocation.findFirst({ where: { id: r.items[0].locationId }, include: { warehouse: { include: { store: true } } } });
  const store = loc?.warehouse.store;
  const storeLine = store ? [store.name, store.street, [store.postalCode, store.city].filter(Boolean).join(" ")].filter((x): x is string => Boolean(x && x.trim())) : [org.name];
  return { pdf: await render(supplierDoc(r, storeLine), org.name), fileName: `Ruecksendeschein-${r.number}.pdf` };
}
