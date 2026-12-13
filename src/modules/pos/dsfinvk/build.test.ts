import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";
import { buildTables, country3, localTime, vatKey, type ExportLine, type ExportReceipt, type ExportShift } from "./build";

const T = (s: string) => new Date(s);
const tse = (n: number, over: Partial<ExportReceipt["tse"]> = {}): ExportReceipt["tse"] => ({
  mode: "FISKALY", status: "SIGNED", txNumber: n, signatureCounter: n + 100, signature: `sig${n}`, algorithm: "ecdsa-plain-SHA384", publicKey: "PUB", serial: "SERIAL-A", clientSerial: "CLIENT-1",
  startAt: T("2026-12-12T09:00:00Z"), endAt: T("2026-12-12T09:01:00Z"), processType: "Kassenbeleg-V1", processData: "Beleg^...", error: null, ...over,
});
const line = (lineNo: number, o: Partial<ExportLine>): ExportLine => ({
  lineNo, kind: "PRODUCT", text: `Artikel ${lineNo}`, quantity: "1", unitPrice: "0", discountPercent: "0", taxRatePercent: "19", gross: "0",
  articleNumber: `A${lineNo}`, gtin: null, categoryCode: "10", categoryName: "Werkzeug", unit: "STK", orderNumber: null, returnNumber: null, ...o,
});
const receipt = (n: number, o: Partial<ExportReceipt>): ExportReceipt => ({
  number: `K1-${String(n).padStart(6, "0")}`, kind: "SALE", status: "COMPLETED", totalGross: "0", note: null, voidReason: null,
  createdAt: T("2026-12-12T09:00:00Z"), completedAt: T("2026-12-12T09:01:00Z"), voidedAt: null, createdById: "u1", createdByName: "Kasse Eins",
  customer: null, lines: [], payments: [], tse: tse(n), ...o,
});

// Wechselgeld 150; Verkauf 3 × 3,33 (19 %) + 10 % Rabatt auf 12,99 (7 %); Kundenauftrag 50 (19 %) mit Karte;
// Retoure −19,99; Abbruch; Einlage 20; Entnahme 100; TSE-Ausfall bei einem Verkauf; Differenz −0,50.
const shift: ExportShift = {
  number: 7,
  openingFloat: "150",
  closedAt: T("2026-12-12T18:30:00Z"),
  countedCash: "90.33",
  register: { code: "K1", tseClientId: "c0ffee00-0000-4000-8000-000000000001" },
  store: { name: "Markt Musterstadt", street: "Musterstraße 1", postalCode: "12345", city: "Musterstadt", country: "DE" },
  receipts: [
    receipt(1, { kind: "OPENING_FLOAT", totalGross: "0", // Altdaten: Betrag nur in der Zahlung
      payments: [{ method: "CASH", amount: "150" }] }),
    receipt(2, {
      totalGross: "21.68",
      lines: [line(1, { quantity: "3", unitPrice: "3.33", gross: "9.99" }), line(2, { unitPrice: "12.99", discountPercent: "10", taxRatePercent: "7", gross: "11.69", gtin: "4006381333931" })],
      payments: [{ method: "CASH", amount: "21.68" }],
    }),
    receipt(3, { totalGross: "50", lines: [line(1, { kind: "ORDER_PAYMENT", text: "Anzahlung Auftrag KA-1", unitPrice: "50", gross: "50", articleNumber: null, orderNumber: "KA-1" })], payments: [{ method: "CARD", amount: "50" }], customer: { number: "K-100", name: "Bau GmbH", type: "BUSINESS", street: null, postalCode: null, city: null, country: "DE", vatId: "DE123" } }),
    receipt(4, { totalGross: "-19.99", lines: [line(1, { kind: "RETURN_REFUND", unitPrice: "19.99", gross: "-19.99", returnNumber: "RT-1" })], payments: [{ method: "CASH", amount: "-19.99" }] }),
    receipt(5, { status: "VOIDED", completedAt: null, voidedAt: T("2026-12-12T10:00:00Z"), voidReason: "Kunde abgesprungen", totalGross: "5", lines: [line(1, { unitPrice: "5", gross: "5" })], tse: tse(5, { processData: "AVBelegabbruch^..." }) }),
    receipt(6, { kind: "CASH_IN", totalGross: "20", payments: [{ method: "CASH", amount: "20" }] }),
    receipt(7, { kind: "CASH_OUT", totalGross: "-100", payments: [{ method: "CASH", amount: "-100" }] }),
    receipt(8, { totalGross: "19.14", lines: [line(1, { unitPrice: "19.14", gross: "19.14" })], payments: [{ method: "CASH", amount: "19.14" }], tse: tse(8, { status: "FAILED", txNumber: null, signatureCounter: null, signature: null, serial: null, error: "TSE nicht erreichbar" }) }),
    receipt(9, { kind: "CASH_DIFFERENCE", totalGross: "-0.50", payments: [{ method: "CASH", amount: "-0.50" }], note: "Münze fehlt" }),
  ],
};
const company = { name: "Baumarkt Müller GmbH", street: "Musterstraße 1", postalCode: "12345", city: "Musterstadt", country: "DEU", taxNumber: "12/345/67890", vatId: "DE000000000" };
const t = buildTables(company, [shift], { softwareVersion: "0.1.0" });
const dsum = (rows: Record<string, unknown>[], col: string) => rows.reduce((s, r) => s.plus(new Decimal(String(r[col] ?? 0))), new Decimal(0)).toFixed(2);

describe("DSFinV-K: Abbildung eines Tagesabschlusses", () => {
  it("füllt Kassenabschluss, Standort und Kasse", () => {
    expect(t["cashpointclosing.csv"]).toEqual([expect.objectContaining({ Z_KASSE_ID: "K1", Z_ERSTELLUNG: "2026-12-12T19:30:00", Z_NR: 7, TAXONOMIE_VERSION: "2.4", Z_START_ID: "K1-000001", Z_ENDE_ID: "K1-000009", NAME: "Baumarkt Müller GmbH", LAND: "DEU", STNR: "12/345/67890" })]);
    expect(t["location.csv"]![0]).toMatchObject({ LOC_NAME: "Markt Musterstadt", LOC_LAND: "DEU" });
    expect(t["cashregister.csv"]![0]).toMatchObject({ KASSE_SERIENNR: "CLIENT-1", KASSE_BASISWAEH_CODE: "EUR", KEINE_UST_ZUORDNUNG: "0" });
    expect(t["tse.csv"]).toEqual([expect.objectContaining({ TSE_ID: 1, TSE_SERIAL: "SERIAL-A", TSE_ZEITFORMAT: "unixTime", TSE_PD_ENCODING: "UTF-8" })]);
    expect(t["slaves.csv"]).toEqual([]);
  });

  it("ordnet Bontypen und Geschäftsvorfälle zu", () => {
    expect(t["transactions.csv"]!.map((r) => [r.BON_ID, r.BON_TYP])).toEqual([
      ["K1-000001", "AVTransfer"], ["K1-000002", "Beleg"], ["K1-000003", "Beleg"], ["K1-000004", "Beleg"], ["K1-000005", "AVBelegabbruch"],
      ["K1-000006", "AVTransfer"], ["K1-000007", "AVTransfer"], ["K1-000008", "Beleg"], ["K1-000009", "AVSonstiger"],
    ]);
    expect(t["transactions.csv"]![4]).toMatchObject({ UMS_BRUTTO: 0, BON_NOTIZ: "Kunde abgesprungen" });
    expect(t["transactions.csv"]![2]).toMatchObject({ KUNDE_NAME: "Bau GmbH", KUNDE_ID: "K-100", KUNDE_TYP: "Unternehmen", KUNDE_LAND: "DEU" });
    expect(t["businesscases.csv"]!.map((r) => [r.GV_TYP, r.GV_NAME, r.UST_SCHLUESSEL, new Decimal(String(r.Z_UMS_BRUTTO)).toFixed(2)])).toEqual([
      ["Anfangsbestand", "Wechselgeld", 5, "150.00"],
      ["DifferenzSollIst", "Kassendifferenz", 5, "-0.50"],
      ["Geldtransit", "Einlage", 5, "20.00"],
      ["Geldtransit", "Entnahme", 5, "-100.00"],
      ["Umsatz", "Artikel", 1, "29.13"],
      ["Umsatz", "Artikel", 2, "11.69"],
      ["Umsatz", "Kundenauftrag", 1, "50.00"],
      ["Umsatz", "Retoure", 1, "-19.99"],
    ]);
    expect(t["references.csv"]!.map((r) => [r.BON_ID, r.REF_TYP, r.REF_NAME, r.REF_BON_ID])).toEqual([
      ["K1-000003", "ExterneSonstige", "Kundenauftrag", "KA-1"],
      ["K1-000004", "ExterneSonstige", "Kundenretoure", "RT-1"],
    ]);
  });

  it("weist Mengen, Rabatte und Steuerschlüssel je Position aus", () => {
    const l = t["lines.csv"]!.filter((r) => r.BON_ID === "K1-000002");
    expect(l.map((r) => [r.POS_ZEILE, r.GV_TYP, String(r.MENGE), String(r.STK_BR), r.GTIN])).toEqual([["1", "Umsatz", "3", "3.33", null], ["2", "Umsatz", "1", "12.99", "4006381333931"]]);
    const refund = t["lines.csv"]!.find((r) => r.BON_ID === "K1-000004")!;
    expect(String(refund.MENGE)).toBe("-1");
    const ia = t["itemamounts.csv"]!.filter((r) => r.BON_ID === "K1-000002" && r.POS_ZEILE === "2");
    expect(ia.map((r) => [r.TYP, r.UST_SCHLUESSEL, new Decimal(String(r.PF_BRUTTO)).toFixed(2)])).toEqual([["base_amount", 2, "12.99"], ["discount", 2, "-1.30"]]);
    expect(vatKey("19")).toBe(1);
    expect(vatKey("7.00")).toBe(2);
    expect(vatKey("0")).toBe(6);
    expect(() => vatKey("13")).toThrow(/13.00/);
  });

  it("vermerkt TSE-Ausfall und Abbruch in transactions_tse", () => {
    const ts = t["transactions_tse.csv"]!;
    expect(ts).toHaveLength(9);
    expect(ts.find((r) => r.BON_ID === "K1-000008")).toMatchObject({ TSE_ID: null, TSE_TANR: null, TSE_TA_FEHLER: "TSE nicht erreichbar" });
    expect(ts.find((r) => r.BON_ID === "K1-000002")).toMatchObject({ TSE_ID: 1, TSE_TANR: 2, TSE_TA_SIGZ: 102, TSE_TA_START: 1797066000, TSE_TA_FEHLER: null });
  });

  it("geht in allen Summen auf", () => {
    const active = (rows: Record<string, unknown>[]) => rows.filter((r) => r.BON_ID !== "K1-000005");
    // Geschäftsvorfälle = Bon-USt-Summen = Positions-USt-Summen (Brutto, Netto, Steuer)
    expect(dsum(t["businesscases.csv"]!, "Z_UMS_BRUTTO")).toBe(dsum(t["transactions_vat.csv"]!, "BON_BRUTTO"));
    expect(dsum(t["businesscases.csv"]!, "Z_UMS_NETTO")).toBe(dsum(t["transactions_vat.csv"]!, "BON_NETTO"));
    expect(dsum(t["businesscases.csv"]!, "Z_UST")).toBe(dsum(t["transactions_vat.csv"]!, "BON_UST"));
    expect(dsum(active(t["lines_vat.csv"]!), "POS_NETTO")).toBe(dsum(t["transactions_vat.csv"]!, "BON_NETTO"));
    // Je Bon und Steuerschlüssel stimmen Positionen und Bonkopf überein
    for (const v of t["transactions_vat.csv"]!) {
      const pos = t["lines_vat.csv"]!.filter((l) => l.BON_ID === v.BON_ID && l.UST_SCHLUESSEL === v.UST_SCHLUESSEL);
      expect([dsum(pos, "POS_BRUTTO"), dsum(pos, "POS_NETTO"), dsum(pos, "POS_UST")]).toEqual([v.BON_BRUTTO, v.BON_NETTO, v.BON_UST].map((x) => new Decimal(String(x)).toFixed(2)));
    }
    // Teilbeträge ergeben die Position
    for (const l of t["lines_vat.csv"]!) {
      const ia = t["itemamounts.csv"]!.filter((r) => r.BON_ID === l.BON_ID && r.POS_ZEILE === l.POS_ZEILE);
      expect([dsum(ia, "PF_BRUTTO"), dsum(ia, "PF_NETTO")]).toEqual([new Decimal(String(l.POS_BRUTTO)).toFixed(2), new Decimal(String(l.POS_NETTO)).toFixed(2)]);
    }
    // Zahlarten = Zahlungen je Bon = Bonumsätze; Bargeld = gezählter Bestand
    expect(dsum(t["payment.csv"]!, "Z_ZAHLART_BETRAG")).toBe(dsum(t["datapayment.csv"]!, "BASISWAEH_BETRAG"));
    expect(dsum(t["payment.csv"]!, "Z_ZAHLART_BETRAG")).toBe(dsum(active(t["transactions.csv"]!), "UMS_BRUTTO"));
    expect(t["payment.csv"]!.map((r) => [r.ZAHLART_TYP, new Decimal(String(r.Z_ZAHLART_BETRAG)).toFixed(2)])).toEqual([["Bar", "90.33"], ["Unbar", "50.00"]]);
    expect(t["cashpointclosing.csv"]![0]).toMatchObject({ Z_SE_ZAHLUNGEN: new Decimal("140.33"), Z_SE_BARZAHLUNGEN: new Decimal("90.33") });
    expect(new Decimal(String(t["cash_per_currency.csv"]![0]!.ZAHLART_BETRAG_WAEH)).toFixed(2)).toBe(shift.countedCash);
  });

  it("rechnet Wechselgeld ohne eigenen Beleg (ältere Schichten) in den Bargeldbestand ein", () => {
    const old = buildTables(company, [{ ...shift, receipts: shift.receipts.filter((r) => r.kind !== "OPENING_FLOAT") }], { softwareVersion: "0.1.0" });
    expect(new Decimal(String(old["cash_per_currency.csv"]![0]!.ZAHLART_BETRAG_WAEH)).toFixed(2)).toBe("90.33");
  });

  it("nutzt Ortszeit Berlin und dreistellige Ländercodes", () => {
    expect(localTime(T("2026-07-01T22:15:05Z"))).toBe("2026-07-02T00:15:05");
    expect(localTime(T("2026-12-31T23:59:59Z"))).toBe("2027-01-01T00:59:59");
    expect([country3("DE"), country3("at"), country3("DEU"), country3("")]).toEqual(["DEU", "AUT", "DEU", "DEU"]);
  });
});
