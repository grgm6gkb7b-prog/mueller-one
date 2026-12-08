import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { ValidationError } from "@/server/errors";
import { suggestMapping } from "./mapping";
import { decodeText, parseCsv, parseImportFile, parseXlsx } from "./parse";

const enc = (s: string) => new TextEncoder().encode(s);

describe("Importdateien lesen", () => {
  it("liest CSV mit Semikolon und UTF-8-BOM", () => {
    const t = parseCsv(enc("﻿Artikelnummer;Bezeichnung;EAN\n100;Dübel 8 mm;4006381333931\n\n"));
    expect(t.headers).toEqual(["Artikelnummer", "Bezeichnung", "EAN"]);
    expect(t.rows).toEqual([{ Artikelnummer: "100", Bezeichnung: "Dübel 8 mm", EAN: "4006381333931" }]);
  });

  it("erkennt Windows-1252-kodierte Excel-CSV (Umlaute)", () => {
    const bytes = new Uint8Array([0x44, 0xfc, 0x62, 0x65, 0x6c]); // "Dübel" in Windows-1252
    expect(decodeText(bytes)).toBe("Dübel");
  });

  it("liest CSV mit Komma als Trennzeichen", () => {
    expect(parseCsv(enc("A,B\n1,2")).rows[0]).toEqual({ A: "1", B: "2" });
  });

  it("benennt doppelte und leere Spaltenüberschriften eindeutig", () => {
    expect(parseCsv(enc("Name;Name;\n1;2;3")).headers).toEqual(["Name", "Name (2)", "Spalte 3"]);
  });

  it("lehnt leere Dateien und unbekannte Formate ab", async () => {
    expect(() => parseCsv(enc("Kopf\n"))).toThrow(ValidationError);
    await expect(parseImportFile("artikel.pdf", enc("x"))).rejects.toThrow(/Dateiformat/);
  });

  it("liest Excel-Dateien und gibt große Zahlen (GTIN) ohne Exponent aus", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Artikel");
    ws.addRow(["Artikelnummer", "EAN", "Preis"]);
    ws.addRow([100001, 4006381333931, 12.5]);
    const buffer = new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    const t = await parseXlsx(buffer);
    expect(t.rows[0]).toEqual({ Artikelnummer: "100001", EAN: "4006381333931", Preis: "12.5" });
  });
});

describe("Spaltenzuordnung", () => {
  it("ordnet typische deutsche Spaltenüberschriften automatisch zu", () => {
    const m = suggestMapping(["Art.-Nr.", "Bezeichnung", "EAN", "Warengruppe", "MwSt", "ME", "Listen-EK", "Lieferant"]);
    expect(m).toMatchObject({
      articleNumber: "Art.-Nr.",
      name: "Bezeichnung",
      gtin: "EAN",
      categoryCode: "Warengruppe",
      taxCodeKey: "MwSt",
      baseUnitCode: "ME",
      listPurchasePrice: "Listen-EK",
      supplierNumber: "Lieferant",
    });
  });

  it("ordnet eine Spalte höchstens einem Feld zu", () => {
    const m = suggestMapping(["Bezeichnung"]);
    expect(Object.values(m).filter((v) => v === "Bezeichnung")).toHaveLength(1);
  });
});
