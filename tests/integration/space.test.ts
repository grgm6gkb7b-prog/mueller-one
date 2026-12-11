import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { ConflictError, ForbiddenError, ValidationError } from "@/server/errors";
import { createProduct } from "@/modules/products/service";
import { createManualPosting } from "@/modules/inventory/service";
import { ensurePricingSetup, loadPriceLists } from "@/modules/pricing/data";
import { addPlacement, createFixture, deleteFixture, getFixture, getSpaceOverview, placementsForProduct, removePlacement, updateFixture, updateFloor, updatePlacement } from "@/modules/space/service";
import { createTestLocations, createTestOrg, key, productInput, resetDatabase, type TestLocations, type TestOrg } from "../support/fixtures";

let org: TestOrg;
let loc: TestLocations;
const NOW = new Date("2026-12-11T09:00:00.000Z");
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

beforeEach(async () => {
  await resetDatabase();
  org = await createTestOrg();
  loc = await createTestLocations(org);
  await ensurePricingSetup(org.id);
});

async function product(name: string, gross: string, overrides: Record<string, unknown> = {}) {
  const p = await createProduct(org.ctx(), productInput(org, { name, ...overrides }));
  const { central } = await loadPriceLists(org.id);
  await db.price.create({ data: { organizationId: org.id, priceListId: central.id, productId: p.id, type: "REGULAR", status: "APPROVED", grossPrice: gross, netPrice: (Number(gross) / 1.19).toFixed(4), taxRatePercent: "19", validFrom: new Date("2025-01-01T00:00:00Z"), effectiveFrom: new Date("2025-01-01T00:00:00Z"), createdById: "seed", createdByName: "Test" } });
  return db.product.findUniqueOrThrow({ where: { id: p.id } });
}
const post = (type: string, productId: string, quantity: string, at: Date, locationId = loc.A) => createManualPosting(org.ctx(), { type, idempotencyKey: key(type), productId, locationId, quantity }, { now: at });
const mgr = () => org.ctx("MARKTLEITUNG");
const fixture = (code: string, extra: Record<string, unknown> = {}) => createFixture(mgr(), { code, name: `Regal ${code}`, type: "GONDOLA", x: 100, y: 100, widthCm: 250, depthCm: 60, rotation: 0, shelfCount: 5, categoryId: org.categories["50"], ...extra });

describe("Flächenmanagement", () => {
  it("plant Regale, platziert Artikel und bewertet Facings gegen den Absatz", async () => {
    const cement = await product("Zement 25 kg", "10.00");
    const screws = await product("Schrauben lose", "2.00");
    const slow = await product("Fliesenkleber Spezial", "20.00");
    const unplaced = await product("Gartenschlauch", "15.00");
    await post("OPENING_BALANCE", cement.id, "1000", ago(200));
    await post("OPENING_BALANCE", screws.id, "100", ago(200));
    await post("OPENING_BALANCE", slow.id, "50", ago(200));
    await post("OPENING_BALANCE", unplaced.id, "40", ago(200));
    await post("SALE", cement.id, "450", ago(10)); // 5 je Tag
    await post("SALE", screws.id, "90", ago(10)); // 1 je Tag
    await post("SALE", slow.id, "9", ago(10)); // 0,1 je Tag
    await post("SALE", unplaced.id, "18", ago(10));
    await post("SALE", cement.id, "500", ago(150)); // außerhalb von 90 Tagen

    await expect(fixture("R-01", { storeId: loc.storeId })).resolves.toBeTruthy();
    await expect(createFixture(org.ctx("LAGER"), { code: "X", name: "X", x: 0, y: 0, widthCm: 100, depthCm: 50, shelfCount: 1 })).rejects.toBeInstanceOf(ForbiddenError);
    const dup = await fixture("R-01").catch((e) => e);
    expect(dup).toBeInstanceOf(ConflictError);
    expect((dup as ConflictError).message).toMatch(/schon vergeben/);
    const bad = await fixture("R-02", { widthCm: 5 }).catch((e) => e);
    expect(bad).toBeInstanceOf(ValidationError);
    expect((bad as ValidationError).details).toMatchObject({ fieldErrors: { widthCm: ["Die Breite: mindestens 10."] } });

    const overview0 = await getSpaceOverview(org.ctx("VERKAUF"), {}, { now: NOW });
    const r1 = overview0.fixtures[0];
    // Zement: 2 Facings à 5 Sack = 10 Sack bei 5 je Tag → 2 Tage → zu wenig
    let f = await addPlacement(mgr(), r1.id, { productId: cement.id, shelfNo: 1, facings: 2, unitsPerFacing: 5, facingWidthCm: 40 });
    f = await addPlacement(mgr(), r1.id, { productId: screws.id, shelfNo: 3, facings: 2, unitsPerFacing: 10, facingWidthCm: 20 });
    f = await addPlacement(mgr(), r1.id, { productId: slow.id, shelfNo: 3, facings: 4, unitsPerFacing: 10, facingWidthCm: 50 });
    await expect(addPlacement(mgr(), r1.id, { productId: slow.id, shelfNo: 3, facings: 1 })).rejects.toThrow(/schon auf Boden 3/);
    await expect(addPlacement(mgr(), r1.id, { productId: slow.id, shelfNo: 6, facings: 1 })).rejects.toThrow(/nur 5 Böden/);
    await expect(addPlacement(org.ctx("VERKAUF"), r1.id, { productId: slow.id, shelfNo: 2, facings: 1 })).rejects.toBeInstanceOf(ForbiddenError);

    expect(f.shelves.map((s) => s.shelfNo)).toEqual([5, 4, 3, 2, 1]);
    const shelf3 = f.shelves.find((s) => s.shelfNo === 3)!;
    expect(shelf3.usage).toEqual({ usedCm: 240, complete: true, percent: 96, overfull: false });
    expect(shelf3.placements.map((p) => [p.articleNumber, p.position])).toEqual([[screws.articleNumber, 1], [slow.articleNumber, 2]]);
    const byId = (id: string) => f.shelves.flatMap((s) => s.placements).find((p) => p.productId === id)!;
    expect(byId(cement.id)).toMatchObject({ capacity: 10, dailySales: "5.00", reachDays: 2, advice: "LOW", suggestedFacings: 7 });
    expect(byId(screws.id)).toMatchObject({ capacity: 20, reachDays: 20, advice: null });
    expect(byId(slow.id)).toMatchObject({ capacity: 40, reachDays: 400, advice: "HIGH", suggestedFacings: 1 });

    // Überbelegter Boden und Facing-Änderung
    f = await updatePlacement(mgr(), r1.id, byId(slow.id).id, { shelfNo: 3, position: 2, facings: 5, unitsPerFacing: 10, facingWidthCm: 50, note: null });
    expect(f.shelves.find((s) => s.shelfNo === 3)!.usage.overfull).toBe(true);

    // Zweites Regal mit Zement: Kapazität zählt zusammen
    const r2 = await fixture("R-02", { x: 300, y: 100, widthCm: 100, rotation: 90 });
    await addPlacement(mgr(), r2.id, { productId: cement.id, shelfNo: 1, facings: 4, unitsPerFacing: 5 });
    const cementNow = (await getFixture(mgr(), r1.id, { now: NOW })).shelves.flatMap((s) => s.placements).find((p) => p.productId === cement.id)!;
    expect(cementNow).toMatchObject({ totalCapacity: 30, reachDays: 6, advice: null, otherFixtures: ["R-02"] });

    // Grundfläche, Überschneidung (R-02 gedreht: 60 × 100 ab x=300 schneidet R-01 bis x=350)
    await expect(updateFloor(mgr(), loc.storeId, { floorWidthCm: "2000", floorDepthCm: "" })).rejects.toBeInstanceOf(ValidationError);
    await updateFloor(mgr(), loc.storeId, { floorWidthCm: 340, floorDepthCm: 1500 });
    const o = await getSpaceOverview(org.ctx("STAMMDATEN"), { storeId: loc.storeId }, { now: NOW });
    expect(o.store.floor).toEqual({ widthCm: 340, depthCm: 1500 });
    const s1 = o.fixtures.find((x) => x.code === "R-01")!;
    const s2 = o.fixtures.find((x) => x.code === "R-02")!;
    expect(s1).toMatchObject({ overlapsWith: ["R-02"], outsideFloor: true, placements: 3, facings: 9 });
    expect(s2).toMatchObject({ plan: { x: 300, y: 100, w: 60, h: 100 }, overlapsWith: ["R-01"], outsideFloor: true });
    // Umsatz: Zement 450 × 10 € nach Facings aufgeteilt (2 von 6 auf R-01), Schrauben 180 €, Kleber 180 €
    expect(s1.revenue).toBe("1860.00");
    expect(s1.revenuePerMeter).toBe("744.00");
    expect(s2.revenue).toBe("3000.00");
    expect(o.issues.map((i) => [i.articleNumber, i.advice])).toEqual([[slow.articleNumber, "HIGH"]]);
    expect(o.unplaced).toEqual([expect.objectContaining({ productId: unplaced.id, sold: "18.000", revenue: "270.00", freeStock: "22.000" })]);
    expect(o.kpis).toMatchObject({ fixtures: 2, frontMeters: "3.5", shelfMeters: "17.5", placedProducts: 3, facings: 13, unplaced: 1, issues: 1 });

    // Ausgelistete Artikel: nicht neu platzierbar, auf der Fläche als Hinweis
    await db.product.update({ where: { id: screws.id }, data: { status: "DELISTED" } });
    await expect(addPlacement(mgr(), r2.id, { productId: screws.id, shelfNo: 1, facings: 1 })).rejects.toThrow(/ausgelistet/);
    expect((await getSpaceOverview(mgr(), {}, { now: NOW })).issues[0]).toMatchObject({ productId: screws.id, advice: "NOT_SALEABLE" });

    // Böden reduzieren nur, wenn frei; Version; Löschen nur leer
    const full = await getFixture(mgr(), r1.id);
    const base = { code: "R-01", name: "Regal R-01", type: "GONDOLA", x: 100, y: 100, widthCm: 250, depthCm: 60, rotation: 0, categoryId: null, locationId: loc.A, note: null };
    await expect(updateFixture(mgr(), r1.id, { ...base, shelfCount: 2, version: full.version })).rejects.toThrow(/Boden 3/);
    const upd = await updateFixture(mgr(), r1.id, { ...base, shelfCount: 4, version: full.version });
    expect(upd).toMatchObject({ shelfCount: 4, locationCode: "A-01", categoryId: null });
    await expect(updateFixture(mgr(), r1.id, { ...base, shelfCount: 4, version: full.version })).rejects.toBeInstanceOf(ConflictError);
    await expect(db.spaceFixture.update({ where: { id: r1.id }, data: { shelfCount: 1 } })).rejects.toThrow();
    await expect(deleteFixture(mgr(), r2.id)).rejects.toThrow(/noch 1 Artikel/);
    const r2v = await getFixture(mgr(), r2.id);
    await removePlacement(mgr(), r2.id, r2v.shelves.flatMap((s) => s.placements)[0].id);
    await expect(deleteFixture(mgr(), r2.id)).resolves.toEqual({ deleted: true });
    expect(upd.history.map((h) => h.action)).toEqual(["UPDATE", "PLACEMENT_UPDATE", "PLACE", "PLACE", "PLACE", "CREATE"]);

    expect(await placementsForProduct(org.ctx("VERKAUF"), cement.id)).toEqual([expect.objectContaining({ fixtureCode: "R-01", shelfNo: 1, facings: 2, capacity: 10 })]);
  });
});
