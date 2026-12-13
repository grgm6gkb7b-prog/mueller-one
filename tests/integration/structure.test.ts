import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { createProduct } from "@/modules/products/service";
import { createManualPosting } from "@/modules/inventory/service";
import { createLocationSeries, getStructure, loadLocationOptions, updateInventorySettings, updateLocation, updateStore, updateWarehouse } from "@/modules/inventory/settings";
import { createTestLocations, createTestOrg, key, productInput, resetDatabase, type TestLocations, type TestOrg } from "../support/fixtures";

let org: TestOrg;
let loc: TestLocations;

beforeEach(async () => {
  await resetDatabase();
  org = await createTestOrg();
  loc = await createTestLocations(org);
});

const store = (o: Record<string, unknown> = {}) => ({ name: "Testmarkt Nord", street: "Hauptstraße 1", postalCode: "12345", city: "Musterstadt", country: "de", isActive: true, ...o });

describe("Märkte, Lager und Lagerplätze pflegen", () => {
  it("ändert Anschrift und Namen mit Protokoll; das Kürzel bleibt", async () => {
    await updateStore(org.ctx(), loc.storeId, store());
    const s = (await getStructure(org.ctx())).stores[0]!;
    expect(s).toMatchObject({ code: "M01", name: "Testmarkt Nord", street: "Hauptstraße 1", postalCode: "12345", city: "Musterstadt", country: "DE", isActive: true });
    const log = await db.auditLog.findFirstOrThrow({ where: { entityType: "Store", entityId: loc.storeId, action: "UPDATE" } });
    expect(log.changes).toMatchObject({ name: { old: "Testmarkt", new: "Testmarkt Nord" } });
    expect(log.changes).not.toHaveProperty("country");
    // unverändert speichern erzeugt keinen weiteren Eintrag
    await updateStore(org.ctx(), loc.storeId, store());
    expect(await db.auditLog.count({ where: { entityType: "Store", entityId: loc.storeId } })).toBe(1);

    await expect(updateStore(org.ctx(), loc.storeId, store({ name: "", country: "Deutschland" }))).rejects.toMatchObject({ fieldErrors: { name: [expect.any(String)], country: [expect.stringMatching(/zwei Buchstaben/)] } });
    await expect(updateStore(org.ctx("LAGER"), loc.storeId, store())).rejects.toBeInstanceOf(ForbiddenError);
    const other = await createTestOrg("Anderer Markt");
    await expect(updateStore(other.ctx(), loc.storeId, store())).rejects.toBeInstanceOf(NotFoundError);
  });

  it("verhindert das Deaktivieren bei Bestand, Standard-Wareneingangsplatz und als einziger Markt", async () => {
    const p = await createProduct(org.ctx(), productInput(org));
    await createManualPosting(org.ctx(), { type: "OPENING_BALANCE", idempotencyKey: key("ob"), productId: p.id, locationId: loc.A, quantity: "5" });
    await updateInventorySettings(org.ctx(), { negativeStockPolicy: "WARN", receiptLabelMode: "NONE", auditApprovalThreshold: "500", defaultReceivingLocationId: loc.OUT });

    const e = await updateWarehouse(org.ctx(), loc.warehouseId, { name: "Verkaufsfläche", isActive: false }).catch((x) => x);
    expect(e).toBeInstanceOf(ConflictError);
    expect(e.message).toMatch(/1 Bestandsposition/);
    await expect(updateWarehouse(org.ctx(), loc.outdoorId, { name: "Außenlager", isActive: false })).rejects.toThrow(/Standard-Lagerplatz für den Wareneingang/);
    await expect(updateLocation(org.ctx(), loc.OUT, { zone: null, description: null, isActive: false })).rejects.toThrow(/Standard-Lagerplatz/);
    const s = await updateStore(org.ctx(), loc.storeId, store({ isActive: false })).catch((x) => x);
    expect(s.message).toMatch(/einzige aktive Markt/);
    expect(s.details.blockers).toEqual(expect.arrayContaining([expect.stringMatching(/Bestandsposition/), expect.stringMatching(/Standard-Lagerplatz/)]));

    // Ein leeres Lager lässt sich deaktivieren; seine Plätze verschwinden aus der Auswahl; Aktivieren nur im aktiven Markt
    const empty = await db.warehouse.create({ data: { storeId: loc.storeId, code: "LEER", name: "Leerlager" } });
    const emptyLoc = await db.warehouseLocation.create({ data: { warehouseId: empty.id, code: "X-01" } });
    await updateWarehouse(org.ctx(), empty.id, { name: "Leerlager alt", isActive: false });
    expect((await loadLocationOptions(org.id)).map((l) => l.id)).not.toContain(emptyLoc.id);
    const second = await db.store.create({ data: { organizationId: org.id, code: "M02", name: "Zweitmarkt" } });
    const wh2 = await db.warehouse.create({ data: { storeId: second.id, code: "VK", name: "Verkauf" } });
    await updateWarehouse(org.ctx(), wh2.id, { name: "Verkauf", isActive: false });
    await updateStore(org.ctx(), second.id, { name: "Zweitmarkt", isActive: false });
    await expect(updateWarehouse(org.ctx(), wh2.id, { name: "Verkauf", isActive: true })).rejects.toMatchObject({ details: { reason: "STORE_INACTIVE" } });
  });

  it("legt Lagerplätze in Serie an: Vorschau, Überspringen vorhandener Plätze, Grenzen", async () => {
    await db.warehouseLocation.create({ data: { warehouseId: loc.warehouseId, code: "B-01-02" } });
    const preview = await createLocationSeries(org.ctx(), { warehouseId: loc.warehouseId, aisleFrom: "A", aisleTo: "B", rackFrom: "1", rackTo: "2", levelFrom: "1", levelTo: "2", zone: "Halle", preview: true });
    expect(preview).toMatchObject({ toCreate: 7, created: 0, warehouseLabel: "M01 · VK Verkaufsfläche" });
    expect(preview.codes.find((c) => c.code === "B-01-02")!.exists).toBe(true);
    expect(await db.warehouseLocation.count({ where: { warehouseId: loc.warehouseId } })).toBe(4);

    const done = await createLocationSeries(org.ctx(), { warehouseId: loc.warehouseId, aisleFrom: "A", aisleTo: "B", rackFrom: 1, rackTo: 2, levelFrom: 1, levelTo: 2, zone: "Halle" });
    expect(done).toMatchObject({ toCreate: 7, created: 7 });
    expect(await db.warehouseLocation.count({ where: { warehouseId: loc.warehouseId, zone: "Halle" } })).toBe(7);
    expect(await db.auditLog.findFirst({ where: { entityType: "Warehouse", action: "CREATE_LOCATIONS" } })).toMatchObject({ changes: { count: 7, first: "A-01-01", last: "B-02-02", skipped: 1 } });
    // Wiederholung legt nichts an
    expect(await createLocationSeries(org.ctx(), { warehouseId: loc.warehouseId, aisleFrom: "A", aisleTo: "B", rackFrom: 1, rackTo: 2, levelFrom: 1, levelTo: 2 })).toMatchObject({ toCreate: 0, created: 0 });

    await expect(createLocationSeries(org.ctx(), { warehouseId: loc.warehouseId, aisleFrom: "A", aisleTo: "Z", rackFrom: 1, rackTo: 99, levelFrom: 1, levelTo: 9 })).rejects.toBeInstanceOf(ValidationError);
    await expect(createLocationSeries(org.ctx(), { warehouseId: loc.warehouseId, aisleFrom: "A", aisleTo: "A", rackFrom: "", rackTo: 2 })).rejects.toMatchObject({ fieldErrors: { rackFrom: [expect.stringMatching(/erste Regal/)] } });
    await expect(createLocationSeries(org.ctx("LAGER"), { warehouseId: loc.warehouseId, aisleFrom: "A", aisleTo: "A", rackFrom: 1, rackTo: 1 })).rejects.toBeInstanceOf(ForbiddenError);
    const other = await createTestOrg("Anderer Markt");
    await expect(createLocationSeries(other.ctx(), { warehouseId: loc.warehouseId, aisleFrom: "A", aisleTo: "A", rackFrom: 1, rackTo: 1 })).rejects.toBeInstanceOf(ValidationError);
  });
});
