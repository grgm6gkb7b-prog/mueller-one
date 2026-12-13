import { strFromU8, unzipSync } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { ForbiddenError, ValidationError } from "@/server/errors";
import { createProduct } from "@/modules/products/service";
import { createManualPosting } from "@/modules/inventory/service";
import { ensurePricingSetup, loadPriceLists } from "@/modules/pricing/data";
import { addToReceipt, closeShift, completeReceipt, createRegister, openShift, recordCashMovement, voidReceipt } from "@/modules/pos/service";
import { exportDsfinvk, getCompany, previewDsfinvk, updateCompany } from "@/modules/pos/dsfinvk/service";
import { TABLES } from "@/modules/pos/dsfinvk/format";
import { createTestLocations, createTestOrg, key, productInput, resetDatabase, type TestLocations, type TestOrg } from "../support/fixtures";

let org: TestOrg;
let loc: TestLocations;
const T0 = new Date("2026-12-11T09:00:00.000Z");
const CLOSE = new Date("2026-12-11T17:30:00.000Z");
const COMPANY = { legalName: "Baumarkt Test GmbH", street: "Teststraße 1", postalCode: "12345", city: "Teststadt", country: "deu", taxNumber: "12/345/67890", vatId: "de 123456789" };

beforeEach(async () => {
  await resetDatabase();
  org = await createTestOrg();
  loc = await createTestLocations(org);
  await ensurePricingSetup(org.id);
});

const kasse = () => org.ctx("VERKAUF");
const ml = () => org.ctx("MARKTLEITUNG");

async function closedShift() {
  const p = await createProduct(org.ctx(), productInput(org, { defaultLocation: "A-01" }));
  const { central } = await loadPriceLists(org.id);
  await db.price.create({ data: { organizationId: org.id, priceListId: central.id, productId: p.id, type: "REGULAR", status: "APPROVED", grossPrice: "11.90", netPrice: "10.0000", taxRatePercent: "19", validFrom: new Date("2026-01-01T00:00:00Z"), effectiveFrom: new Date("2026-01-01T00:00:00Z"), createdById: "seed", createdByName: "Test" } });
  await createManualPosting(org.ctx(), { type: "OPENING_BALANCE", idempotencyKey: key("ob"), productId: p.id, locationId: loc.A, quantity: "20" });
  const r = await createRegister(ml(), { storeId: loc.storeId, code: "K1", name: "Kasse 1", locationId: loc.B });
  const s = await openShift(kasse(), r.id, { openingFloat: "100" }, { now: T0 });
  const b = await addToReceipt(kasse(), r.id, { code: p.fields.articleNumber, quantity: "2" }, { now: T0 });
  await completeReceipt(kasse(), b.id, { payments: [{ method: "CASH", amount: "23.80", tendered: "25" }] }, { now: T0 });
  const b2 = await addToReceipt(kasse(), r.id, { code: p.fields.articleNumber }, { now: T0 });
  await completeReceipt(kasse(), b2.id, { payments: [{ method: "CARD", amount: "11.90" }] }, { now: T0 });
  const v = await addToReceipt(kasse(), r.id, { code: p.fields.articleNumber }, { now: T0 });
  await voidReceipt(kasse(), v.id, { reason: "Test" }, { now: T0 });
  await recordCashMovement(kasse(), r.id, { kind: "CASH_OUT", amount: "50", reason: "Bank" }, { now: T0 });
  await closeShift(kasse(), s.id, { countedCash: "73,00" }, { now: CLOSE });
  return { register: r, shift: s };
}

function parseCsv(text: string): string[][] {
  expect(text.endsWith("\r\n")).toBe(true);
  return text.slice(0, -2).split("\r\n").map((l) => l.split(";"));
}

describe("DSFinV-K-Export", () => {
  it("pflegt die Unternehmensdaten nur mit Verwaltungsrecht und prüft USt-IdNr. und Land", async () => {
    await expect(updateCompany(kasse(), COMPANY)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(updateCompany(ml(), { ...COMPANY, vatId: "123" })).rejects.toBeInstanceOf(ValidationError);
    const c = await updateCompany(ml(), COMPANY);
    expect(c).toMatchObject({ legalName: "Baumarkt Test GmbH", country: "DEU", vatId: "DE123456789", complete: true });
    expect(await getCompany(kasse())).toMatchObject({ city: "Teststadt" });
    expect(await db.auditLog.count({ where: { organizationId: org.id, action: "UPDATE_COMPANY" } })).toBe(1);
  });

  it("exportiert einen Tagesabschluss als ZIP mit allen 20 Tabellen, index.xml und DTD", async () => {
    await closedShift();
    await expect(exportDsfinvk(kasse(), { from: "2026-12-11", to: "2026-12-11" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(exportDsfinvk(ml(), { from: "2026-12-11", to: "2026-12-11" })).rejects.toThrow(/Unternehmensdaten/);
    await updateCompany(ml(), COMPANY);
    await expect(exportDsfinvk(ml(), { from: "2026-12-12", to: "2026-12-11" })).rejects.toBeInstanceOf(ValidationError);
    await expect(exportDsfinvk(ml(), { from: "2026-12-12", to: "2026-12-12" })).rejects.toThrow(/keinen Tagesabschluss/);

    expect(await previewDsfinvk(ml(), { from: "2026-12-01", to: "2026-12-31" })).toMatchObject({ shifts: 1, receipts: 6, simulationReceipts: 6, registers: ["K1"], company: { complete: true } });
    const res = await exportDsfinvk(ml(), { from: "2026-12-11", to: "2026-12-11" });
    expect(res).toMatchObject({ fileName: "DSFinV-K_2026-12-11_2026-12-11.zip", shifts: 1, receipts: 6 });

    const files = unzipSync(res.zip);
    expect(Object.keys(files).sort()).toEqual(["gdpdu-01-09-2004.dtd", "index.xml", ...TABLES.map((t) => t.file)].sort());
    expect([...files["index.xml"]!.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // UTF-8-BOM wie im Original
    const index = strFromU8(files["index.xml"]!);
    expect(index).toContain("<Name>Baumarkt Test GmbH</Name>");

    const csv = Object.fromEntries(TABLES.map((t) => [t.file, parseCsv(strFromU8(files[t.file]!))]));
    for (const t of TABLES) expect(csv[t.file]![0]).toEqual(t.columns.map((c) => c.name));
    for (const t of TABLES) for (const row of csv[t.file]!.slice(1)) expect(row).toHaveLength(t.columns.length);

    const count = (f: string) => csv[f]!.length - 1;
    expect(count("cashpointclosing.csv")).toBe(1);
    expect(count("transactions.csv")).toBe(6); // Anfangsbestand, 2 Verkäufe, Abbruch, Entnahme, Differenz
    expect(count("transactions_tse.csv")).toBe(6);
    const col = (f: string, name: string) => TABLES.find((t) => t.file === f)!.columns.findIndex((c) => c.name === name);
    expect(csv["transactions.csv"]!.slice(1).map((r) => r[col("transactions.csv", "BON_TYP")])).toEqual(['"AVTransfer"', '"Beleg"', '"Beleg"', '"AVBelegabbruch"', '"AVTransfer"', '"AVSonstiger"']);
    const cp = csv["cashpointclosing.csv"]![1]!;
    expect(cp.slice(0, 3)).toEqual(['"K1"', '"2026-12-11T18:30:00"', "1"]);
    expect(cp[col("cashpointclosing.csv", "Z_SE_BARZAHLUNGEN")]).toBe("73,00"); // 100 + 23,80 − 50 − 0,80 Differenz
    expect(cp[col("cashpointclosing.csv", "Z_SE_ZAHLUNGEN")]).toBe("84,90");
    expect(csv["cash_per_currency.csv"]![1]![col("cash_per_currency.csv", "ZAHLART_BETRAG_WAEH")]).toBe("73,00");
    expect(csv["businesscases.csv"]!.slice(1).map((r) => [r[col("businesscases.csv", "GV_TYP")], r[col("businesscases.csv", "Z_UMS_BRUTTO")]])).toEqual([
      ['"Anfangsbestand"', "100,00000"],
      ['"DifferenzSollIst"', "-0,80000"],
      ['"Geldtransit"', "-50,00000"],
      ['"Umsatz"', "35,70000"],
    ]);
    expect(await db.auditLog.count({ where: { organizationId: org.id, entityType: "DsfinvkExport" } })).toBe(1);
  });

  it("filtert nach Kasse und Abschlusstag in Ortszeit", async () => {
    const { register } = await closedShift();
    await updateCompany(ml(), COMPANY);
    const other = await createRegister(ml(), { storeId: loc.storeId, code: "K2", name: "Kasse 2" });
    expect(await previewDsfinvk(ml(), { from: "2026-12-11", to: "2026-12-11", registerId: other.id })).toMatchObject({ shifts: 0 });
    const res = await exportDsfinvk(ml(), { from: "2026-12-11", to: "2026-12-11", registerId: register.id });
    expect(res.fileName).toBe("DSFinV-K_2026-12-11_2026-12-11_K1.zip");
    expect(await previewDsfinvk(ml(), { from: "2026-12-10", to: "2026-12-10" })).toMatchObject({ shifts: 0 });
  });
});
