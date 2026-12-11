import PDFDocument from "pdfkit";
import { requirePermission } from "@/server/authz/guard";
import type { InventoryContext } from "@/modules/inventory/context";
import { qrModules } from "@/modules/labels/layout";
import { POS_PAYMENT_LABELS, POS_RECEIPT_KIND_LABELS } from "./labels";
import { getReceipt, getShift, type ReceiptView, type ShiftView } from "./service";

/**
 * Kassenbon und Z-Bon als PDF im Format eines Bondruckers (80 mm breit, Länge nach Inhalt).
 *
 * Der Bon enthält die Pflichtangaben nach § 6 KassenSichV: Unternehmen und Anschrift, Datum und
 * Uhrzeit von Vorgangsbeginn und -ende, Menge und Art der Ware, Transaktionsnummer, Entgelt und
 * Steuer je Steuersatz, Seriennummern von TSE und Kasse, Signaturzähler und Prüfwert (Signatur),
 * dazu den QR-Code nach DSFinV-K. Eine TSE-Simulation und ein TSE-Ausfall stehen deutlich auf dem Bon.
 */

const MM = 72 / 25.4;
const W = 80 * MM;
const M = 4 * MM;
const euro = (v: string | number) => Number(v).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
const qty = (v: string | number) => Number(v).toLocaleString("de-DE", { maximumFractionDigits: 3 });
const dt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "medium", timeStyle: "medium" }) : "–");
const rate = (v: string) => `${Number(v).toLocaleString("de-DE")} %`;

class Slip {
  doc: PDFKit.PDFDocument;
  y = M;
  private chunks: Buffer[] = [];
  done: Promise<Buffer>;
  constructor(title: string, heightMm: number) {
    this.doc = new PDFDocument({ size: [W, heightMm * MM], margin: M, info: { Title: title, Producer: "MÜLLER ONE", Creator: "MÜLLER ONE Kasse" } });
    this.doc.on("data", (c: Buffer) => this.chunks.push(c));
    this.done = new Promise<Buffer>((resolve, reject) => {
      this.doc.on("end", () => resolve(Buffer.concat(this.chunks)));
      this.doc.on("error", reject);
    });
  }
  text(t: string, opts: { bold?: boolean; size?: number; align?: "left" | "center" | "right" } = {}) {
    this.doc.font(opts.bold ? "Helvetica-Bold" : "Helvetica").fontSize(opts.size ?? 8).fillColor("#000");
    this.doc.text(t, M, this.y, { width: W - 2 * M, align: opts.align ?? "left" });
    this.y = this.doc.y + 1;
  }
  row(l: string, r: string, opts: { bold?: boolean; size?: number } = {}) {
    this.doc.font(opts.bold ? "Helvetica-Bold" : "Helvetica").fontSize(opts.size ?? 8).fillColor("#000");
    const h = this.doc.heightOfString(l, { width: W - 2 * M - 26 * MM });
    this.doc.text(l, M, this.y, { width: W - 2 * M - 26 * MM });
    this.doc.text(r, W - M - 25 * MM, this.y, { width: 25 * MM, align: "right" });
    this.y += h + 1;
  }
  rule() {
    this.y += 2;
    this.doc.moveTo(M, this.y).lineTo(W - M, this.y).lineWidth(0.4).dash(2, { space: 2 }).strokeColor("#000").stroke().undash();
    this.y += 4;
  }
  gap(mm = 2) {
    this.y += mm * MM;
  }
  qr(content: string) {
    const modules = qrModules(content);
    const size = 34 * MM;
    const cell = size / modules.length;
    const x0 = (W - size) / 2;
    for (let r = 0; r < modules.length; r++) for (let c = 0; c < modules.length; c++) if (modules[r][c]) this.doc.rect(x0 + c * cell, this.y + r * cell, cell, cell).fill("#000");
    this.y += size + 4;
  }
  end() {
    this.doc.end();
    return this.done;
  }
}

function receiptHeight(r: ReceiptView) {
  return 150 + r.lines.length * 9 + r.taxGroups.length * 5 + r.payments.length * 5 + (r.tse.qrCode ? 40 : 0);
}

export function renderReceipt(r: ReceiptView): Promise<Buffer> {
  const s = new Slip(`Bon ${r.number}`, receiptHeight(r));
  s.text(r.organizationName, { bold: true, size: 11, align: "center" });
  s.text([r.store.name, ...r.store.addressLines].join("\n"), { align: "center" });
  if (r.tse.mode === "SIMULATION") {
    s.gap(1);
    s.text("TRAININGSBELEG – TSE-Simulation. Kein gültiger Kassenbeleg.", { bold: true, align: "center" });
  }
  s.rule();
  if (r.kind !== "SALE") {
    s.text(POS_RECEIPT_KIND_LABELS[r.kind], { bold: true, size: 10 });
    if (r.note) s.text(`Grund: ${r.note}`);
    for (const p of r.payments) s.row(POS_PAYMENT_LABELS[p.method], euro(p.amount), { bold: true });
  } else {
    if (r.customer) s.text(`Kunde ${r.customer.customerNumber} · ${r.customer.name}`);
    for (const l of r.lines) {
      const head = l.articleNumber && l.kind === "PRODUCT" ? `${l.text}\n${l.articleNumber}` : l.text;
      s.row(head, `${euro(l.gross)} ${taxMark(r, l.taxRatePercent)}`);
      if (l.kind === "PRODUCT" && (Number(l.quantity) !== 1 || Number(l.discountPercent) > 0)) {
        s.text(`  ${qty(l.quantity)} ${l.unit ?? ""} × ${euro(l.unitPrice)}${Number(l.discountPercent) > 0 ? ` − ${qty(l.discountPercent)} % Rabatt` : ""}`, { size: 7 });
      }
      if (l.kind === "RETURN_REFUND") s.text(`  ${qty(l.quantity)} × ${euro(l.unitPrice)} erstattet`, { size: 7 });
    }
    s.rule();
    s.row(r.status === "VOIDED" ? "ABGEBROCHEN" : "SUMME", euro(r.total), { bold: true, size: 11 });
    for (const p of r.payments) {
      s.row(p.tendered ? `${POS_PAYMENT_LABELS[p.method]} gegeben` : Number(p.amount) < 0 ? `Auszahlung ${POS_PAYMENT_LABELS[p.method].toLowerCase()}` : POS_PAYMENT_LABELS[p.method], euro(p.tendered ?? p.amount));
    }
    if (r.changeGiven && Number(r.changeGiven) > 0) s.row("Rückgeld", euro(r.changeGiven), { bold: true });
    if (r.status === "VOIDED") s.text(`Abbruch: ${r.voidReason ?? ""}`);
    s.gap(1);
    for (const [i, g] of r.taxGroups.entries()) s.row(`${String.fromCharCode(65 + i)} = ${rate(g.ratePercent)} USt auf ${euro(g.gross)} (netto ${euro(g.net)})`, euro(g.tax), { size: 7 });
  }
  s.rule();
  s.text(`Bon ${r.number} · Kasse ${r.register.code} · ${r.createdByName}`, { size: 7 });
  s.text(`Datum ${dt(r.completedAt ?? r.voidedAt ?? r.createdAt)}`, { size: 7 });
  s.rule();
  if (r.tse.status === "FAILED") {
    s.text("Sicherungseinrichtung ausgefallen", { bold: true });
    s.text(`Der Vorgang konnte nicht signiert werden${r.tse.error ? ` (${r.tse.error})` : ""}.`, { size: 7 });
  } else {
    s.text("TSE-Daten", { bold: true, size: 7 });
    s.text(
      [
        `Transaktion: ${r.tse.txNumber ?? "–"}`,
        `Start: ${dt(r.tse.startAt)}`,
        `Ende: ${dt(r.tse.endAt)}`,
        `Signaturzähler: ${r.tse.signatureCounter ?? "–"}`,
        `Seriennummer TSE: ${r.tse.serial ?? "–"}`,
        `Seriennummer Kasse: ${r.tse.clientSerial ?? "–"}`,
        `Signatur: ${r.tse.signature ?? "ausstehend"}`,
      ].join("\n"),
      { size: 6 },
    );
    if (r.tse.qrCode) {
      s.gap(1);
      s.qr(r.tse.qrCode);
    }
  }
  s.text("Vielen Dank für Ihren Einkauf!", { align: "center" });
  return s.end();
}

function taxMark(r: ReceiptView, ratePercent: string) {
  const i = r.taxGroups.findIndex((g) => g.ratePercent === ratePercent);
  return i >= 0 ? String.fromCharCode(65 + i) : "";
}

export function renderShift(z: ShiftView): Promise<Buffer> {
  const rep = z.report;
  const s = new Slip(`Z-Bon ${z.register.code}-${z.number}`, 150 + rep.taxGroups.length * 5);
  s.text(z.status === "CLOSED" ? `Z-Bon Nr. ${z.number}` : `X-Bon (Zwischenbericht) Schicht ${z.number}`, { bold: true, size: 11, align: "center" });
  s.text(`Kasse ${z.register.code} · ${z.register.name} · ${z.register.storeName}`, { align: "center" });
  s.rule();
  s.row("Geöffnet", `${dt(z.openedAt)}`, { size: 7 });
  s.row("von", z.openedByName, { size: 7 });
  if (z.closedAt) {
    s.row("Abgeschlossen", dt(z.closedAt), { size: 7 });
    s.row("von", z.closedByName ?? "", { size: 7 });
  }
  s.rule();
  s.row("Verkaufsbons", String(rep.receipts));
  s.row("Abgebrochene Bons", String(rep.voided));
  if (rep.tseFailures) s.row("Bons ohne TSE-Signatur", String(rep.tseFailures), { bold: true });
  s.row("Umsatz brutto", euro(rep.salesGross), { bold: true });
  s.row("  davon Artikel", euro(rep.byKind.products));
  s.row("  davon Kundenaufträge", euro(rep.byKind.orderPayments));
  s.row("  davon Erstattungen", euro(rep.byKind.refunds));
  s.gap(1);
  for (const g of rep.taxGroups) s.row(`${rate(g.ratePercent)}: brutto ${euro(g.gross)}, netto ${euro(g.net)}`, euro(g.tax), { size: 7 });
  s.rule();
  s.row("Bar", euro(rep.byMethod.cash));
  s.row("Karte", euro(rep.byMethod.card));
  s.rule();
  s.row("Wechselgeld (Anfang)", euro(rep.openingFloat));
  s.row("Einlagen", euro(rep.cashIn));
  s.row("Entnahmen", euro(rep.cashOut));
  s.row("Soll-Bestand Bargeld", euro(z.expectedCash), { bold: true });
  if (z.countedCash !== null) {
    s.row("Gezählt", euro(z.countedCash), { bold: true });
    s.row("Differenz", euro(z.difference ?? "0"), { bold: true });
    if (z.closeNote) s.text(`Bemerkung: ${z.closeNote}`, { size: 7 });
  }
  return s.end();
}

export async function receiptPdf(ctx: InventoryContext, id: string) {
  requirePermission(ctx, "pos.read");
  const r = await getReceipt(ctx, id);
  return { pdf: await renderReceipt(r), fileName: `Bon-${r.number}.pdf` };
}

export async function shiftPdf(ctx: InventoryContext, id: string) {
  requirePermission(ctx, "pos.read");
  const z = await getShift(ctx, id);
  return { pdf: await renderShift(z), fileName: `${z.status === "CLOSED" ? "Z-Bon" : "X-Bon"}-${z.register.code}-${z.number}.pdf` };
}
