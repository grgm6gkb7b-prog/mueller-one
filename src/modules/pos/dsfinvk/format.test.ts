import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";
import { INDEX_XML_2_4 } from "./assets";
import { formatNumber, formatText, indexXml, parseIndexXml, TABLES, tableByFile, toCsv } from "./format";

describe("DSFinV-K: Tabellenbeschreibung", () => {
  it("liest alle 20 Tabellen der amtlichen index.xml 2.4", () => {
    expect(TABLES.map((t) => t.file)).toEqual([
      "cashpointclosing.csv", "location.csv", "cashregister.csv", "slaves.csv", "pa.csv", "tse.csv", "vat.csv", "businesscases.csv", "payment.csv", "cash_per_currency.csv",
      "transactions.csv", "datapayment.csv", "lines.csv", "itemamounts.csv", "subitems.csv", "transactions_tse.csv", "transactions_vat.csv", "lines_vat.csv", "allocation_groups.csv", "references.csv",
    ]);
    expect(TABLES.reduce((n, t) => n + t.columns.length, 0)).toBe(219);
    for (const t of TABLES) expect(t.columns.slice(0, 3).map((c) => c.name)).toEqual(["Z_KASSE_ID", "Z_ERSTELLUNG", "Z_NR"]);
  });

  it("übernimmt Typen, Längen und Nachkommastellen", () => {
    const c = tableByFile("cashpointclosing.csv").columns;
    expect(c.find((x) => x.name === "Z_KASSE_ID")).toEqual({ name: "Z_KASSE_ID", type: "text", maxLength: 50 });
    expect(c.find((x) => x.name === "Z_NR")).toEqual({ name: "Z_NR", type: "number", accuracy: 0 });
    expect(c.find((x) => x.name === "Z_SE_ZAHLUNGEN")).toEqual({ name: "Z_SE_ZAHLUNGEN", type: "number", accuracy: 2 });
    expect(tableByFile("lines.csv").columns.find((x) => x.name === "MENGE")).toEqual({ name: "MENGE", type: "number", accuracy: 3 });
    expect(tableByFile("lines_vat.csv").columns.find((x) => x.name === "POS_BRUTTO")).toEqual({ name: "POS_BRUTTO", type: "number", accuracy: 5 });
    expect(parseIndexXml(INDEX_XML_2_4)).toEqual(TABLES);
  });

  it("setzt den Datenlieferanten in die index.xml ein und behält BOM und Doctype", () => {
    const x = indexXml({ name: "Müller & Söhne <GmbH>", location: "Musterstraße 1, 12345 Musterstadt", comment: "Test" });
    expect(x.startsWith("﻿<?xml")).toBe(true);
    expect(x).toContain('<!DOCTYPE DataSet SYSTEM "gdpdu-01-09-2004.dtd">');
    expect(x).toContain("<Name>Müller &amp; Söhne &lt;GmbH&gt;</Name>");
    expect(x.match(/<Table>/g)).toHaveLength(20);
  });
});

describe("DSFinV-K: CSV", () => {
  it("formatiert Zahlen mit Dezimalkomma und fester Genauigkeit, ohne Tausenderpunkt", () => {
    expect(formatNumber("1234.5", 2)).toBe("1234,50");
    expect(formatNumber(new Decimal("-1.5"), 5)).toBe("-1,50000");
    expect(formatNumber(3, 0)).toBe("3");
    expect(formatNumber("2.0005", 3)).toBe("2,001");
    expect(formatNumber(null, 2)).toBe("");
  });

  it("setzt Text in Anführungszeichen, verdoppelt innere und kürzt auf die zulässige Länge", () => {
    expect(formatText('Schraube 6" lang', 50)).toBe('"Schraube 6"" lang"');
    expect(formatText("Zeile\r\nzwei", 50)).toBe('"Zeile zwei"');
    expect(formatText("äöüßabc", 4)).toBe('"äöüß"');
    expect(formatText(null, 10)).toBe("");
  });

  it("schreibt Kopfzeile und Sätze mit Semikolon und CRLF und lehnt unbekannte Spalten ab", () => {
    const t = tableByFile("payment.csv");
    const csv = toCsv(t, [{ Z_KASSE_ID: "K1", Z_ERSTELLUNG: "2026-12-13T18:00:00", Z_NR: 1, ZAHLART_TYP: "Bar", ZAHLART_NAME: "Bar", Z_ZAHLART_BETRAG: "40" }]);
    expect(csv).toBe('Z_KASSE_ID;Z_ERSTELLUNG;Z_NR;ZAHLART_TYP;ZAHLART_NAME;Z_ZAHLART_BETRAG\r\n"K1";"2026-12-13T18:00:00";1;"Bar";"Bar";40,00\r\n');
    expect(() => toCsv(t, [{ FOO: 1 }])).toThrow(/FOO/);
  });
});
