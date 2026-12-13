import Decimal from "decimal.js";
import { taxGroups } from "../calc";
import type { Row } from "./format";

/**
 * Baut die 20 Tabellen der DSFinV-K 2.4 aus abgeschlossenen Schichten (Tagesabschlüssen).
 * Reine Funktion ohne Datenbankzugriff, damit Abbildung und Summen einzeln testbar sind.
 *
 * Abbildung (Begründung in docs/22-dsfinvk.md):
 * - Ein Tagesabschluss (Z-Bon) einer Kasse = ein Kassenabschluss (Z_KASSE_ID = Kassennummer, Z_NR = Z-Nummer).
 * - Verkaufsbon = BON_TYP „Beleg“, abgebrochener Bon = „AVBelegabbruch“ (Umsatz 0, Positionen bleiben
 *   sichtbar, kein Umsatz in businesscases), Einlage/Entnahme/Anfangsbestand = „AVTransfer“,
 *   Kassendifferenz = „AVSonstiger“.
 * - Artikel, Zahlungen auf Kundenaufträge und Erstattungen von Retouren sind GV_TYP „Umsatz“;
 *   Einlage/Entnahme „Geldtransit“, Wechselgeld „Anfangsbestand“, Differenz „DifferenzSollIst“.
 * - Netto und Steuer je Position werden so verteilt, dass sie je Bon und Steuersatz genau die Werte des
 *   gedruckten Bons ergeben (transactions_vat).
 */

type Num = string | number | Decimal;
const d = (v: Num) => new Decimal(v);
const c2 = (v: Decimal) => v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

export type ExportCompany = { name: string; street: string | null; postalCode: string | null; city: string | null; country: string; taxNumber: string | null; vatId: string | null };
export type ExportLine = {
  lineNo: number;
  kind: "PRODUCT" | "ORDER_PAYMENT" | "RETURN_REFUND";
  text: string;
  quantity: Num;
  unitPrice: Num;
  discountPercent: Num;
  taxRatePercent: Num;
  gross: Num;
  articleNumber: string | null;
  gtin: string | null;
  categoryCode: string | null;
  categoryName: string | null;
  unit: string | null;
  orderNumber: string | null;
  returnNumber: string | null;
};
export type ExportReceipt = {
  number: string;
  kind: "SALE" | "CASH_IN" | "CASH_OUT" | "CASH_DIFFERENCE" | "OPENING_FLOAT";
  status: "OPEN" | "COMPLETED" | "VOIDED";
  totalGross: Num;
  note: string | null;
  voidReason: string | null;
  createdAt: Date;
  completedAt: Date | null;
  voidedAt: Date | null;
  createdById: string;
  createdByName: string;
  customer: { number: string; name: string; type: "PRIVATE" | "BUSINESS"; street: string | null; postalCode: string | null; city: string | null; country: string; vatId: string | null } | null;
  lines: ExportLine[];
  payments: { method: "CASH" | "CARD"; amount: Num }[];
  tse: {
    mode: string;
    status: "STARTED" | "PENDING" | "SIGNED" | "FAILED";
    txNumber: number | null;
    signatureCounter: number | null;
    signature: string | null;
    algorithm: string | null;
    publicKey: string | null;
    serial: string | null;
    clientSerial: string | null;
    startAt: Date | null;
    endAt: Date | null;
    processType: string | null;
    processData: string | null;
    error: string | null;
  };
};
export type ExportShift = {
  number: number;
  openingFloat: Num;
  closedAt: Date;
  countedCash: Num | null;
  register: { code: string; tseClientId: string };
  store: { name: string; street: string | null; postalCode: string | null; city: string | null; country: string };
  receipts: ExportReceipt[];
};
export type ExportMeta = { softwareVersion: string };
export type Tables = Record<string, Row[]>;

// ─────────────────────────────────────────────────────────────
// Hilfen
// ─────────────────────────────────────────────────────────────

const BERLIN = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
/** Ortszeit Europe/Berlin als „YYYY-MM-DDTHH:MM:SS“ */
export const localTime = (at: Date | null) => (at ? BERLIN.format(at).replace(" ", "T") : null);
const unix = (at: Date | null) => (at ? Math.floor(at.getTime() / 1000) : null);

const ISO3: Record<string, string> = { DE: "DEU", AT: "AUT", CH: "CHE", NL: "NLD", BE: "BEL", FR: "FRA", LU: "LUX", DK: "DNK", PL: "POL", CZ: "CZE", IT: "ITA", ES: "ESP" };
export const country3 = (c: string | null | undefined) => {
  const v = (c ?? "").trim().toUpperCase();
  return v.length === 3 ? v : ISO3[v] ?? (v || "DEU");
};

/** Umsatzsteuerschlüssel nach DSFinV-K (Anhang): 1 = 19 %, 2 = 7 %, 3 = 10,7 %, 4 = 5,5 %, 5 = nicht steuerbar, 6 = steuerfrei, 11 = 16 %, 12 = 5 %. */
export const VAT_KEYS = [
  { key: 1, rate: "19.00", text: "Regulärer Steuersatz" },
  { key: 2, rate: "7.00", text: "Ermäßigter Steuersatz" },
  { key: 3, rate: "10.70", text: "Durchschnittsatz (§ 24 Abs. 1 Nr. 3 UStG)" },
  { key: 4, rate: "5.50", text: "Durchschnittsatz (§ 24 Abs. 1 Nr. 1 UStG)" },
  { key: 5, rate: "0.00", text: "Nicht Steuerbar" },
  { key: 6, rate: "0.00", text: "Umsatzsteuerfrei" },
  { key: 7, rate: "0.00", text: "UmsatzsteuerNichtErmittelbar" },
  { key: 11, rate: "16.00", text: "Historischer regulärer Steuersatz" },
  { key: 12, rate: "5.00", text: "Historischer ermäßigter Steuersatz" },
] as const;
export const NOT_TAXABLE = 5;

export function vatKey(ratePercent: Num): number {
  const rate = d(ratePercent).toFixed(2);
  if (rate === "0.00") return 6;
  const k = VAT_KEYS.find((v) => v.rate === rate && v.key !== 5 && v.key !== 7);
  if (!k) throw new Error(`DSFinV-K: Für den Steuersatz ${rate} % gibt es keinen Umsatzsteuerschlüssel.`);
  return k.key;
}

const CASH_KIND: Record<Exclude<ExportReceipt["kind"], "SALE">, { gvTyp: string; gvName: string; bonTyp: string; text: string }> = {
  CASH_IN: { gvTyp: "Geldtransit", gvName: "Einlage", bonTyp: "AVTransfer", text: "Einlage" },
  CASH_OUT: { gvTyp: "Geldtransit", gvName: "Entnahme", bonTyp: "AVTransfer", text: "Entnahme" },
  OPENING_FLOAT: { gvTyp: "Anfangsbestand", gvName: "Wechselgeld", bonTyp: "AVTransfer", text: "Anfangsbestand (Wechselgeld)" },
  CASH_DIFFERENCE: { gvTyp: "DifferenzSollIst", gvName: "Kassendifferenz", bonTyp: "AVSonstiger", text: "Kassendifferenz beim Tagesabschluss" },
};
const LINE_GV: Record<ExportLine["kind"], string> = { PRODUCT: "Artikel", ORDER_PAYMENT: "Kundenauftrag", RETURN_REFUND: "Retoure" };
const zahlart = (m: "CASH" | "CARD") => (m === "CASH" ? { ZAHLART_TYP: "Bar", ZAHLART_NAME: "Bar" } : { ZAHLART_TYP: "Unbar", ZAHLART_NAME: "Karte" });
const bonNr = (number: string) => Number(number.match(/(\d+)$/)?.[1] ?? 0);

type VatLine = { key: number; gross: Decimal; net: Decimal; tax: Decimal };
type NormLine = {
  posZeile: string;
  text: string;
  gvTyp: string;
  gvName: string;
  line: ExportLine | null;
  vat: VatLine;
  base: VatLine;
};

/**
 * Positionen eines Bons mit Netto/Steuer. Je Steuersatz wird Netto so verteilt, dass die Summe
 * genau dem Netto des Bons (taxGroups, wie gedruckt) entspricht; die Rundungsdifferenz trägt die
 * letzte Position des Steuersatzes.
 */
export function receiptLines(r: ExportReceipt): { lines: NormLine[]; vat: VatLine[] } {
  if (r.kind !== "SALE") {
    const amount = c2(r.payments.reduce((s, p) => s.plus(d(p.amount)), new Decimal(0)));
    const k = CASH_KIND[r.kind];
    const vat = { key: NOT_TAXABLE, gross: amount, net: amount, tax: new Decimal(0) };
    return { lines: [{ posZeile: "1", text: k.text, gvTyp: k.gvTyp, gvName: k.gvName, line: null, vat, base: vat }], vat: [vat] };
  }
  const groups = taxGroups(r.lines.map((l) => ({ gross: l.gross, taxRatePercent: l.taxRatePercent })));
  const out: NormLine[] = [];
  for (const g of groups) {
    const rate = d(g.ratePercent);
    const factor = new Decimal(1).plus(rate.div(100));
    const inGroup = r.lines.filter((l) => d(l.taxRatePercent).toFixed(2) === g.ratePercent);
    let restNet = d(g.net);
    inGroup.forEach((l, i) => {
      const gross = d(l.gross);
      const net = i === inGroup.length - 1 ? restNet : c2(gross.div(factor));
      restNet = restNet.minus(net);
      const sign = l.kind === "RETURN_REFUND" ? -1 : 1;
      const baseGross = c2(d(l.quantity).times(d(l.unitPrice)).times(sign));
      const baseNet = c2(baseGross.div(factor));
      out.push({
        posZeile: String(l.lineNo),
        text: l.text,
        gvTyp: "Umsatz",
        gvName: LINE_GV[l.kind],
        line: l,
        vat: { key: vatKey(g.ratePercent), gross, net, tax: gross.minus(net) },
        base: { key: vatKey(g.ratePercent), gross: baseGross, net: baseNet, tax: baseGross.minus(baseNet) },
      });
    });
  }
  out.sort((a, b) => Number(a.posZeile) - Number(b.posZeile));
  return { lines: out, vat: groups.map((g) => ({ key: vatKey(g.ratePercent), gross: d(g.gross), net: d(g.net), tax: d(g.tax) })) };
}

// ─────────────────────────────────────────────────────────────
// Tabellen
// ─────────────────────────────────────────────────────────────

export function buildTables(company: ExportCompany, shifts: ExportShift[], meta: ExportMeta): Tables {
  const t: Tables = Object.fromEntries(
    ["cashpointclosing.csv", "location.csv", "cashregister.csv", "slaves.csv", "pa.csv", "tse.csv", "vat.csv", "businesscases.csv", "payment.csv", "cash_per_currency.csv", "transactions.csv", "datapayment.csv", "lines.csv", "itemamounts.csv", "subitems.csv", "transactions_tse.csv", "transactions_vat.csv", "lines_vat.csv", "allocation_groups.csv", "references.csv"].map((f) => [f, [] as Row[]]),
  );
  const push = (file: string, row: Row) => t[file]!.push(row);

  for (const s of shifts) {
    const z = { Z_KASSE_ID: s.register.code, Z_ERSTELLUNG: localTime(s.closedAt), Z_NR: s.number };
    const receipts = [...s.receipts].filter((r) => r.status !== "OPEN").sort((a, b) => bonNr(a.number) - bonNr(b.number));
    const done = receipts.filter((r) => r.status === "COMPLETED");
    const payments = done.flatMap((r) => r.payments);
    const total = (m?: "CASH" | "CARD") => c2(payments.filter((p) => !m || p.method === m).reduce((a, p) => a.plus(d(p.amount)), new Decimal(0)));
    const hasOpening = receipts.some((r) => r.kind === "OPENING_FLOAT");
    const cashEnd = total("CASH").plus(hasOpening ? 0 : d(s.openingFloat));

    // Stammdaten
    push("cashpointclosing.csv", {
      ...z,
      Z_BUCHUNGSTAG: null,
      TAXONOMIE_VERSION: "2.4",
      Z_START_ID: receipts[0]?.number ?? null,
      Z_ENDE_ID: receipts.at(-1)?.number ?? null,
      NAME: company.name,
      STRASSE: company.street,
      PLZ: company.postalCode,
      ORT: company.city,
      LAND: country3(company.country),
      STNR: company.taxNumber,
      USTID: company.vatId,
      Z_SE_ZAHLUNGEN: total(),
      Z_SE_BARZAHLUNGEN: total("CASH"),
    });
    push("location.csv", { ...z, LOC_NAME: s.store.name, LOC_STRASSE: s.store.street, LOC_PLZ: s.store.postalCode, LOC_ORT: s.store.city, LOC_LAND: country3(s.store.country), LOC_USTID: company.vatId });
    const clientSerial = receipts.find((r) => r.tse.clientSerial)?.tse.clientSerial ?? s.register.tseClientId;
    push("cashregister.csv", { ...z, KASSE_BRAND: "MÜLLER ONE", KASSE_MODELL: "Web-Kasse", KASSE_SERIENNR: clientSerial, KASSE_SW_BRAND: "MÜLLER ONE", KASSE_SW_VERSION: meta.softwareVersion, KASSE_BASISWAEH_CODE: "EUR", KEINE_UST_ZUORDNUNG: "0" });

    const tseIds = new Map<string, number>();
    for (const r of receipts) {
      if (!r.tse.serial || tseIds.has(r.tse.serial)) continue;
      tseIds.set(r.tse.serial, tseIds.size + 1);
      push("tse.csv", { ...z, TSE_ID: tseIds.size, TSE_SERIAL: r.tse.serial, TSE_SIG_ALGO: r.tse.algorithm, TSE_ZEITFORMAT: "unixTime", TSE_PD_ENCODING: "UTF-8", TSE_PUBLIC_KEY: r.tse.publicKey, TSE_ZERTIFIKAT_I: null, TSE_ZERTIFIKAT_II: null });
    }

    const usedKeys = new Set<number>();
    const business = new Map<string, { GV_TYP: string; GV_NAME: string; UST_SCHLUESSEL: number; gross: Decimal; net: Decimal; tax: Decimal }>();

    // Einzelaufzeichnungen
    for (const r of receipts) {
      const voided = r.status === "VOIDED";
      const bon = { ...z, BON_ID: r.number };
      const { lines, vat } = receiptLines(r);
      const bonTyp = voided ? "AVBelegabbruch" : r.kind === "SALE" ? "Beleg" : CASH_KIND[r.kind].bonTyp;
      push("transactions.csv", {
        ...bon,
        BON_NR: bonNr(r.number),
        BON_TYP: bonTyp,
        BON_NAME: r.kind === "SALE" ? null : CASH_KIND[r.kind].gvName,
        TERMINAL_ID: null,
        BON_STORNO: "0",
        BON_START: localTime(r.createdAt),
        BON_ENDE: localTime(r.completedAt ?? r.voidedAt),
        BEDIENER_ID: r.createdById,
        BEDIENER_NAME: r.createdByName,
        UMS_BRUTTO: voided ? 0 : r.kind === "SALE" ? d(r.totalGross) : lines[0]!.vat.gross,
        KUNDE_NAME: r.customer?.name ?? null,
        KUNDE_ID: r.customer?.number ?? null,
        KUNDE_TYP: r.customer ? (r.customer.type === "BUSINESS" ? "Unternehmen" : "Privatkunde") : null,
        KUNDE_STRASSE: r.customer?.street ?? null,
        KUNDE_PLZ: r.customer?.postalCode ?? null,
        KUNDE_ORT: r.customer?.city ?? null,
        KUNDE_LAND: r.customer ? country3(r.customer.country) : null,
        KUNDE_USTID: r.customer?.vatId ?? null,
        BON_NOTIZ: voided ? r.voidReason : r.note,
      });
      if (!voided) {
        for (const p of ["CASH", "CARD"] as const) {
          const amount = c2(r.payments.filter((x) => x.method === p).reduce((a, x) => a.plus(d(x.amount)), new Decimal(0)));
          if (r.payments.some((x) => x.method === p)) push("datapayment.csv", { ...bon, ...zahlart(p), ZAHLWAEH_CODE: null, ZAHLWAEH_BETRAG: null, BASISWAEH_BETRAG: amount });
        }
        for (const v of vat) {
          usedKeys.add(v.key);
          push("transactions_vat.csv", { ...bon, UST_SCHLUESSEL: v.key, BON_BRUTTO: v.gross, BON_NETTO: v.net, BON_UST: v.tax });
        }
      }
      for (const l of lines) {
        const pos = { ...bon, POS_ZEILE: l.posZeile };
        const src = l.line;
        const refund = src?.kind === "RETURN_REFUND";
        push("lines.csv", {
          ...pos,
          GUTSCHEIN_NR: null,
          ARTIKELTEXT: l.text,
          POS_TERMINAL_ID: null,
          GV_TYP: l.gvTyp,
          GV_NAME: l.gvName,
          INHAUS: "0",
          P_STORNO: "0",
          AGENTUR_ID: 0,
          ART_NR: src?.articleNumber ?? null,
          GTIN: src?.gtin ?? null,
          WARENGR_ID: src?.categoryCode ?? null,
          WARENGR: src?.categoryName ?? null,
          MENGE: src ? d(src.quantity).times(refund ? -1 : 1) : 1,
          FAKTOR: 1,
          EINHEIT: src?.unit ?? null,
          STK_BR: src ? d(src.unitPrice) : l.vat.gross,
        });
        push("itemamounts.csv", { ...pos, TYP: "base_amount", UST_SCHLUESSEL: l.base.key, PF_BRUTTO: l.base.gross, PF_NETTO: l.base.net, PF_UST: l.base.tax });
        if (!l.base.gross.eq(l.vat.gross)) {
          push("itemamounts.csv", { ...pos, TYP: "discount", UST_SCHLUESSEL: l.vat.key, PF_BRUTTO: l.vat.gross.minus(l.base.gross), PF_NETTO: l.vat.net.minus(l.base.net), PF_UST: l.vat.tax.minus(l.base.tax) });
        }
        push("lines_vat.csv", { ...pos, UST_SCHLUESSEL: l.vat.key, POS_BRUTTO: l.vat.gross, POS_NETTO: l.vat.net, POS_UST: l.vat.tax });
        if (src?.orderNumber) push("references.csv", { ...pos, REF_TYP: "ExterneSonstige", REF_NAME: "Kundenauftrag", REF_DATUM: null, REF_Z_KASSE_ID: null, REF_Z_NR: null, REF_BON_ID: src.orderNumber });
        if (src?.returnNumber) push("references.csv", { ...pos, REF_TYP: "ExterneSonstige", REF_NAME: "Kundenretoure", REF_DATUM: null, REF_Z_KASSE_ID: null, REF_Z_NR: null, REF_BON_ID: src.returnNumber });
        if (!voided) {
          usedKeys.add(l.vat.key);
          const k = `${l.gvTyp}|${l.gvName}|${l.vat.key}`;
          const b = business.get(k) ?? { GV_TYP: l.gvTyp, GV_NAME: l.gvName, UST_SCHLUESSEL: l.vat.key, gross: new Decimal(0), net: new Decimal(0), tax: new Decimal(0) };
          business.set(k, { ...b, gross: b.gross.plus(l.vat.gross), net: b.net.plus(l.vat.net), tax: b.tax.plus(l.vat.tax) });
        }
      }
      const tseId = r.tse.serial ? tseIds.get(r.tse.serial) ?? null : null;
      push("transactions_tse.csv", {
        ...bon,
        TSE_ID: tseId,
        TSE_TANR: r.tse.txNumber,
        TSE_TA_START: unix(r.tse.startAt),
        TSE_TA_ENDE: unix(r.tse.endAt),
        TSE_TA_VORGANGSART: r.tse.processType,
        TSE_TA_SIGZ: r.tse.signatureCounter,
        TSE_TA_SIG: r.tse.signature,
        TSE_TA_FEHLER: r.tse.status === "SIGNED" ? null : r.tse.error ?? (r.tse.status === "FAILED" ? "TSE-Ausfall" : "Signatur nicht abgeschlossen"),
        TSE_VORGANGSDATEN: r.tse.processData,
      });
    }

    // Kassenabschluss: Steuersätze, Geschäftsvorfälle, Zahlarten, Bargeld
    for (const v of VAT_KEYS) if (usedKeys.has(v.key) || v.key <= 7) push("vat.csv", { ...z, UST_SCHLUESSEL: v.key, UST_SATZ: d(v.rate), UST_BESCHR: v.text });
    for (const b of [...business.values()].sort((a, c) => `${a.GV_TYP}${a.GV_NAME}${a.UST_SCHLUESSEL}`.localeCompare(`${c.GV_TYP}${c.GV_NAME}${c.UST_SCHLUESSEL}`))) {
      push("businesscases.csv", { ...z, GV_TYP: b.GV_TYP, GV_NAME: b.GV_NAME, AGENTUR_ID: 0, UST_SCHLUESSEL: b.UST_SCHLUESSEL, Z_UMS_BRUTTO: b.gross, Z_UMS_NETTO: b.net, Z_UST: b.tax });
    }
    for (const m of ["CASH", "CARD"] as const) if (payments.some((p) => p.method === m)) push("payment.csv", { ...z, ...zahlart(m), Z_ZAHLART_BETRAG: total(m) });
    push("cash_per_currency.csv", { ...z, ZAHLART_WAEH: "EUR", ZAHLART_BETRAG_WAEH: cashEnd });
  }
  return t;
}
