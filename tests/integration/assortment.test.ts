import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { ForbiddenError, ValidationError } from "@/server/errors";
import { createProduct, getProductHistory } from "@/modules/products/service";
import { createManualPosting, reversePosting } from "@/modules/inventory/service";
import { ensurePricingSetup, loadPriceLists } from "@/modules/pricing/data";
import { analysisCsv, applyAssortmentClasses, buildAssortmentAnalysis, updateAssortmentSettings } from "@/modules/assortment/service";
import { createTestLocations, createTestOrg, key, productInput, resetDatabase, type TestLocations, type TestOrg } from "../support/fixtures";

let org: TestOrg;
let loc: TestLocations;
const NOW = new Date("2026-12-11T09:00:00.000Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

beforeEach(async () => {
  await resetDatabase();
  org = await createTestOrg();
  loc = await createTestLocations(org);
  await ensurePricingSetup(org.id);
});

async function product(name: string, gross: string | null, overrides: Record<string, unknown> = {}) {
  const p = await createProduct(org.ctx(), productInput(org, { name, ...overrides }));
  if (gross) {
    const { central } = await loadPriceLists(org.id);
    await db.price.create({ data: { organizationId: org.id, priceListId: central.id, productId: p.id, type: "REGULAR", status: "APPROVED", grossPrice: gross, netPrice: (Number(gross) / 1.19).toFixed(4), taxRatePercent: "19", validFrom: new Date("2025-01-01T00:00:00Z"), effectiveFrom: new Date("2025-01-01T00:00:00Z"), createdById: "seed", createdByName: "Test" } });
  }
  return p;
}
const post = (type: string, productId: string, quantity: string, at: Date) => createManualPosting(org.ctx(), { type, idempotencyKey: key(type), productId, locationId: loc.A, quantity }, { now: at });

/** Anfangsbestand vor einem Jahr und Verkäufe je Periode (Index 0 = jüngste Periode) */
async function history(productId: string, perPeriod: number[], opening = "2000") {
  await post("OPENING_BALANCE", productId, opening, ago(370));
  for (const [i, q] of perPeriod.entries()) if (q > 0) await post("SALE", productId, String(q), ago(i * 30 + 2));
}

describe("ABC/XYZ-Analyse", () => {
  it("klassifiziert nach Umsatz und Gleichmäßigkeit, zählt Retouren und Stornos und erkennt Langsamdreher", async () => {
    const steady = await product("Zement 25 kg", "10.00");
    const wavy = await product("Blumenerde 40 l", "5.00");
    const rare = await product("Gartenhaus", "100.00");
    const slow = await product("Fliesenkleber Spezial", "20.00");
    const noPrice = await product("Schrauben lose", null);
    await history(steady.id, Array(12).fill(100)); // 1.200 − 10 Retoure = 1.190 × 10 € = 11.900 €
    await history(wavy.id, [40, 0, 40, 0, 40, 0, 40, 0, 40, 0, 40, 0]); // 240 × 5 € = 1.200 €
    await history(rare.id, [0, 0, 0, 0, 0, 0, 0, 0, 0, 12, 0, 0]); // 12 × 100 € = 1.200 €
    await post("OPENING_BALANCE", slow.id, "30", ago(370));
    await history(noPrice.id, [5, 5, 5]);
    // Kundenretoure und Storno eines Verkaufs mindern den Absatz
    await post("CUSTOMER_RETURN", steady.id, "10", ago(1));
    const wrong = await post("SALE", steady.id, "100", ago(1));
    await reversePosting(org.ctx(), wrong.postingId, { reason: "Fehlbuchung" }, { now: ago(1) });

    const a = await buildAssortmentAnalysis(org.ctx("EINKAUF"), {}, { now: NOW });
    const by = (id: string) => a.items.find((i) => i.productId === id)!;
    expect(a.periodDays).toBe(360);
    expect(by(steady.id)).toMatchObject({ sold: "1190.000", revenue: "11900.00", abc: "A", xyz: "X", rank: 1, valueBasis: "PRICE", slowMover: false });
    expect(by(wavy.id)).toMatchObject({ revenue: "1200.00", abc: "B", xyz: "Y", cv: "1.000" });
    expect(by(rare.id)).toMatchObject({ abc: "B", xyz: "Z" });
    // Ohne Verkaufspreis wird mit dem Einstandspreis bewertet (Testlieferant 4,25 €)
    expect(by(noPrice.id)).toMatchObject({ valueBasis: "COST", revenue: "63.75", abc: "C", xyz: "Z" });
    expect(by(slow.id)).toMatchObject({ sold: "0.000", abc: "C", xyz: "Z", xyzReason: "NO_DEMAND", slowMover: true, daysSinceSale: null, stockValue: "127.50" });
    expect(a.totals).toMatchObject({ products: 5, revenue: "14363.75", slowMovers: 2, noSales: 1, changed: 5 });
    expect(a.matrix.find((m) => m.cell === "AX")).toMatchObject({ count: 1, sharePercent: "82.85" });
    expect(by(steady.id).series).toHaveLength(12);

    // Filter: Langsamdreher, Matrixfeld, Suche
    expect((await buildAssortmentAnalysis(org.ctx(), { view: "SLOW" }, { now: NOW })).filtered.map((i) => i.name)).toEqual(["Gartenhaus", "Fliesenkleber Spezial"]);
    expect((await buildAssortmentAnalysis(org.ctx(), { cell: "BZ" }, { now: NOW })).filtered.map((i) => i.name)).toEqual(["Gartenhaus"]);
    expect((await buildAssortmentAnalysis(org.ctx(), { q: "zement" }, { now: NOW })).filtered).toHaveLength(1);
    expect((await buildAssortmentAnalysis(org.ctx(), { cell: "QQ", view: "unbekannt" }, { now: NOW })).filtered).toHaveLength(5);

    const csv = analysisCsv(a.items);
    expect(csv.startsWith("﻿Rang;Artikelnummer")).toBe(true);
    expect(csv).toContain(";Zement 25 kg;");
    expect(csv).toContain(";11900,00;");
  });

  it("lässt die XYZ-Klasse bei kurzer Historie offen und übernimmt sie dann nicht", async () => {
    const fresh = await product("Neuheit Akkuschrauber", "99.00");
    await post("OPENING_BALANCE", fresh.id, "20", ago(20));
    await post("SALE", fresh.id, "3", ago(5));
    const a = await buildAssortmentAnalysis(org.ctx(), {}, { now: NOW });
    expect(a.items[0]).toMatchObject({ abc: "A", xyz: null, xyzReason: "SHORT_HISTORY", series: ["3.000"] });
    expect(a.unclassified.A).toBe(1);
    await db.product.update({ where: { id: fresh.id }, data: { xyzClass: "Y" } });
    await applyAssortmentClasses(org.ctx("EINKAUF"), {}, { now: NOW });
    expect(await db.product.findUniqueOrThrow({ where: { id: fresh.id } })).toMatchObject({ abcClass: "A", xyzClass: "Y" });
  });
});

describe("Übernahme in den Artikelstamm und Vorgaben", () => {
  it("übernimmt nur mit Recht, protokolliert je Artikel und im Lauf, und ist wiederholbar", async () => {
    const steady = await product("Zement 25 kg", "10.00");
    const wavy = await product("Blumenerde 40 l", "5.00");
    await history(steady.id, Array(12).fill(100));
    await history(wavy.id, [40, 0, 40, 0, 40, 0, 40, 0, 40, 0, 40, 0]);

    await expect(applyAssortmentClasses(org.ctx("STAMMDATEN"), {}, { now: NOW })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(buildAssortmentAnalysis(org.ctx("LAGER"), {}, { now: NOW })).rejects.toBeInstanceOf(ForbiddenError);
    expect((await buildAssortmentAnalysis(org.ctx("STAMMDATEN"), {}, { now: NOW })).items).toHaveLength(2);

    // Nur ausgewählte Artikel
    const one = await applyAssortmentClasses(org.ctx("EINKAUF"), { productIds: [steady.id] }, { now: NOW });
    expect(one).toMatchObject({ changed: 1, analyzed: 2 });
    expect(await db.product.findUniqueOrThrow({ where: { id: steady.id } })).toMatchObject({ abcClass: "A", xyzClass: "X", version: 2 });
    expect(await db.product.findUniqueOrThrow({ where: { id: wavy.id } })).toMatchObject({ abcClass: null, xyzClass: null });
    const hist = await getProductHistory(org.ctx(), steady.id);
    expect(hist[0]).toMatchObject({ action: "ASSORTMENT_CLASS", changes: { abcClass: { old: null, new: "A" }, xyzClass: { old: null, new: "X" } } });

    const all = await applyAssortmentClasses(org.ctx("EINKAUF"), {}, { now: NOW });
    expect(all.changed).toBe(1);
    expect((await applyAssortmentClasses(org.ctx("EINKAUF"), {}, { now: NOW })).changed).toBe(0);
    const a = await buildAssortmentAnalysis(org.ctx(), {}, { now: NOW });
    expect(a.totals.changed).toBe(0);
    expect(a.lastRun).toMatchObject({ changedCount: 0, analyzedCount: 2, createdByName: "Test EINKAUF" });
    expect(await db.assortmentRun.count()).toBe(3);
    await expect(db.$executeRaw`UPDATE assortment_runs SET changed_count = 5`).rejects.toThrow();
    await expect(db.$executeRaw`DELETE FROM assortment_runs`).rejects.toThrow();
  });

  it("prüft und protokolliert die Vorgaben, die Klassen folgen den Grenzen", async () => {
    const steady = await product("Zement 25 kg", "10.00");
    const wavy = await product("Blumenerde 40 l", "5.00");
    await history(steady.id, Array(12).fill(100));
    await history(wavy.id, [40, 0, 40, 0, 40, 0, 40, 0, 40, 0, 40, 0]);
    const base = { periodCount: 12, aSharePercent: "80", bSharePercent: "95", xMaxCv: "0,5", yMaxCv: "1", slowMoverDays: 90 };
    await expect(updateAssortmentSettings(org.ctx("EINKAUF"), { ...base, aSharePercent: "96" })).rejects.toBeInstanceOf(ValidationError);
    await expect(updateAssortmentSettings(org.ctx("EINKAUF"), { ...base, xMaxCv: "2" })).rejects.toBeInstanceOf(ValidationError);
    await expect(updateAssortmentSettings(org.ctx("EINKAUF"), { ...base, periodCount: 2 })).rejects.toBeInstanceOf(ValidationError);
    await expect(updateAssortmentSettings(org.ctx("STAMMDATEN"), base)).rejects.toBeInstanceOf(ForbiddenError);

    const s = await updateAssortmentSettings(org.ctx("EINKAUF"), { ...base, yMaxCv: "0,9", periodCount: 6 });
    expect(s).toMatchObject({ periodCount: 6, xMaxCv: "0.500", yMaxCv: "0.900" });
    const a = await buildAssortmentAnalysis(org.ctx(), {}, { now: NOW });
    expect(a.periodDays).toBe(180);
    expect(a.items.find((i) => i.productId === wavy.id)).toMatchObject({ xyz: "Z", series: ["0.000", "40.000", "0.000", "40.000", "0.000", "40.000"] });
    const log = await db.auditLog.findFirstOrThrow({ where: { entityType: "AssortmentSettings" } });
    expect(log.changes).toMatchObject({ periodCount: { old: 12, new: 6 }, yMaxCv: { old: "1.000", new: "0.900" } });
    await expect(db.$executeRaw`UPDATE assortment_settings SET a_share_percent = 99`).rejects.toThrow();
  });
});
