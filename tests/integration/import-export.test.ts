import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { ConflictError, ForbiddenError, ValidationError } from "@/server/errors";
import { exportProductsCsv, exportProductsXlsx } from "@/modules/products/export";
import { commitImportBatch, createImportBatch, validateImportBatch } from "@/modules/products/import/service";
import { createProduct, getProduct, getProductHistory, listProducts } from "@/modules/products/service";
import { createTestOrg, productInput, resetDatabase, testGtin, type TestOrg } from "../support/fixtures";

let org: TestOrg;

beforeEach(async () => {
  await resetDatabase();
  org = await createTestOrg();
});

const csv = (lines: string[]) => new TextEncoder().encode(lines.join("\n"));

const HEADER = "Artikelnummer;Bezeichnung;EAN;Warengruppe;MwSt;ME;EKE;Faktor;Mindestbestand;Zielbestand;Lieferant;Lief.-Art.-Nr.;Listen-EK;Status";

function rows(gtins: string[]) {
  return [
    HEADER,
    `700001;Fliesenkleber flexibel 25 kg;${gtins[0]};5010;1;SACK;PAL;40;20;80;L1;FK-25;9,80;Aktiv`,
    `700002;Mörtel 30 kg;${gtins[1]};5010;1;SACK;;;10;50;L1;M-30;6,10;In Anlage`,
    `700003;Fehlerhafter Artikel;4006381333932;5010;1;SACK;;;;;;;;`, // falsche Prüfziffer
    `700004;Unbekannte Einheit;;5010;1;FASS;;;;;;;;`,
    `700001;Doppelte Zeile;;5010;1;SACK;;;;;;;;`,
  ];
}

describe("Artikelimport (Migration Wizard)", () => {
  it("prüft ohne zu buchen, übernimmt dann und protokolliert die Herkunft", async () => {
    const gtins = [testGtin(), testGtin()];
    const up = await createImportBatch(org.ctx(), "artikel.csv", csv(rows(gtins)));
    expect(up.batch.totalRows).toBe(5);
    expect(up.suggestedMapping).toMatchObject({ articleNumber: "Artikelnummer", name: "Bezeichnung", gtin: "EAN", baseUnitCode: "ME" });

    const mapping = { ...up.suggestedMapping, purchaseUnitCode: "EKE", purchaseUnitFactor: "Faktor", supplierArticleNumber: "Lief.-Art.-Nr." };
    const v = await validateImportBatch(org.ctx(), up.batch.id, { mapping, mode: "UPSERT" });
    expect(v.toCreate).toBe(2);
    expect(v.batch.errorRows).toBe(3);
    expect(await db.product.count()).toBe(0); // Testimport bucht nichts

    const byRow = new Map(v.rows.map((r) => [r.rowNumber, r]));
    expect(byRow.get(3)!.errors.join(" ")).toMatch(/Prüfziffer/);
    expect(byRow.get(4)!.errors.join(" ")).toMatch(/Basiseinheit „FASS“ ist unbekannt/);
    expect(byRow.get(5)!.errors.join(" ")).toMatch(/mehrfach.*Zeile 1/);

    const c = await commitImportBatch(org.ctx(), up.batch.id);
    expect(c.batch).toMatchObject({ status: "COMMITTED", createdCount: 2, updatedCount: 0, errorRows: 3 });

    const list = await listProducts(org.ctx(), { q: "Fliesenkleber" });
    const p = await getProduct(org.ctx(), list.items[0].id);
    expect(p.fields).toMatchObject({ articleNumber: "700001", gtin: gtins[0], purchaseUnitFactor: "40", minStock: "20", status: "ACTIVE" });
    expect(p.fields.suppliers[0]).toMatchObject({ supplierArticleNumber: "FK-25", listPurchasePrice: "9.8", isPreferred: true });
    const history = await getProductHistory(org.ctx(), p.id);
    expect(history[0]).toMatchObject({ action: "IMPORT_CREATE", importBatchId: up.batch.id });
  });

  it("verhindert doppelte Übernahme desselben Imports (Idempotenz)", async () => {
    const up = await createImportBatch(org.ctx(), "a.csv", csv(rows([testGtin(), testGtin()])));
    await validateImportBatch(org.ctx(), up.batch.id, { mapping: up.suggestedMapping });
    await commitImportBatch(org.ctx(), up.batch.id);
    await expect(commitImportBatch(org.ctx(), up.batch.id)).rejects.toBeInstanceOf(ConflictError);
    expect(await db.product.count()).toBe(2);
  });

  it("lässt bei gleichzeitiger Übernahme genau einen Aufruf buchen", async () => {
    const up = await createImportBatch(org.ctx(), "a.csv", csv(rows([testGtin(), testGtin()])));
    await validateImportBatch(org.ctx(), up.batch.id, { mapping: up.suggestedMapping });
    const results = await Promise.allSettled([1, 2, 3].map(() => commitImportBatch(org.ctx(), up.batch.id)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.product.count()).toBe(2);
    expect(await db.auditLog.count({ where: { action: "IMPORT_CREATE" } })).toBe(2);
  });

  it("erkennt eine bereits importierte Datei und überspringt unveränderte Artikel", async () => {
    const file = csv(rows([testGtin(), testGtin()]));
    const first = await createImportBatch(org.ctx(), "a.csv", file);
    await validateImportBatch(org.ctx(), first.batch.id, { mapping: first.suggestedMapping });
    await commitImportBatch(org.ctx(), first.batch.id);

    const second = await createImportBatch(org.ctx(), "a-kopie.csv", file);
    expect(second.duplicateOf?.id).toBe(first.batch.id);
    const v = await validateImportBatch(org.ctx(), second.batch.id, { mapping: second.suggestedMapping });
    expect(v.toCreate).toBe(0);
    expect(v.toUpdate).toBe(0);
    expect(v.batch.skippedCount).toBe(2);
  });

  it("aktualisiert bestehende Artikel nur in gefüllten Spalten", async () => {
    const existing = await createProduct(org.ctx(), productInput(org, { articleNumber: "800001", name: "Alt", brand: "BauStark", minStock: "5" }));
    const up = await createImportBatch(org.ctx(), "u.csv", csv(["Artikelnummer;Bezeichnung;Marke;Mindestbestand", "800001;Neu;;7,5"]));
    const v = await validateImportBatch(org.ctx(), up.batch.id, { mapping: up.suggestedMapping, mode: "UPSERT" });
    expect(v.toUpdate).toBe(1);
    await commitImportBatch(org.ctx(), up.batch.id);
    const p = await getProduct(org.ctx(), existing.id);
    expect(p.fields).toMatchObject({ name: "Neu", brand: "BauStark", minStock: "7.5" });
    expect(p.version).toBe(2);
    const [h] = await getProductHistory(org.ctx(), existing.id);
    expect(h.action).toBe("IMPORT_UPDATE");
    expect(Object.keys(h.changes).sort()).toEqual(["minStock", "name"]);
  });

  it("überspringt bestehende Artikel im Modus Nur-Neuanlage", async () => {
    await createProduct(org.ctx(), productInput(org, { articleNumber: "800001" }));
    const up = await createImportBatch(org.ctx(), "u.csv", csv(["Artikelnummer;Bezeichnung", "800001;Neu", "800002;Ganz neu"]));
    const v = await validateImportBatch(org.ctx(), up.batch.id, { mapping: up.suggestedMapping, mode: "CREATE_ONLY" });
    expect(v.toCreate).toBe(1);
    expect(v.toUpdate).toBe(0);
    expect(v.batch.skippedCount).toBe(1);
  });

  it("verlangt die Zuordnung der Pflichtfelder", async () => {
    const up = await createImportBatch(org.ctx(), "u.csv", csv(["Nummer;Text", "1;A"]));
    await expect(validateImportBatch(org.ctx(), up.batch.id, { mapping: { articleNumber: "Nummer" } })).rejects.toBeInstanceOf(ValidationError);
    await expect(validateImportBatch(org.ctx(), up.batch.id, { mapping: { articleNumber: "Nummer", name: "Gibt es nicht" } })).rejects.toBeInstanceOf(ValidationError);
  });

  it("verweigert Import ohne Berechtigung und Zugriff auf fremde Importe", async () => {
    await expect(createImportBatch(org.ctx("EINKAUF"), "u.csv", csv(["A;B", "1;2"]))).rejects.toBeInstanceOf(ForbiddenError);
    const other = await createTestOrg("Fremd");
    const up = await createImportBatch(org.ctx(), "u.csv", csv(["Artikelnummer;Bezeichnung", "1;A"]));
    await expect(validateImportBatch(other.ctx(), up.batch.id, { mapping: up.suggestedMapping })).rejects.toThrow(/nicht gefunden/);
  });

  it("verarbeitet Excel-Dateien", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Tabelle1");
    ws.addRow(["Artikelnummer", "Artikelbezeichnung", "GTIN"]);
    const gtin = testGtin();
    ws.addRow([900001, "Gartenschlauch 25 m", Number(gtin)]);
    const up = await createImportBatch(org.ctx(), "artikel.xlsx", new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer));
    await validateImportBatch(org.ctx(), up.batch.id, { mapping: up.suggestedMapping });
    await commitImportBatch(org.ctx(), up.batch.id);
    const r = await listProducts(org.ctx(), { q: gtin });
    expect(r.items[0]).toMatchObject({ articleNumber: "900001", gtin });
  });
});

describe("Export", () => {
  it("exportiert gefilterte Artikel als CSV (Excel-kompatibel) und XLSX", async () => {
    await createProduct(org.ctx(), productInput(org, { articleNumber: "100001", name: "Dübel; 8 mm", minStock: "12.5" }));
    await createProduct(org.ctx(), productInput(org, { articleNumber: "100002", name: "=HYPERLINK(\"x\")" }));
    const text = await exportProductsCsv(org.ctx(), { q: "100001" });
    expect(text.startsWith("﻿")).toBe(true);
    const lines = text.slice(1).trim().split(/\r?\n/);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('"Dübel; 8 mm"');
    expect(lines[1]).toContain("12,5");

    const injected = await exportProductsCsv(org.ctx(), { q: "100002" });
    expect(injected).toContain("'=HYPERLINK"); // Schutz vor Formel-Injection in Excel

    const xlsx = await exportProductsXlsx(org.ctx(), {});
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx as unknown as ArrayBuffer);
    expect(wb.worksheets[0].rowCount).toBe(3);
  });

  it("verweigert den Export ohne Berechtigung", async () => {
    await expect(exportProductsCsv(org.ctx("LAGER"), {})).rejects.toBeInstanceOf(ForbiddenError);
  });
});
