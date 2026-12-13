import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { createProduct } from "@/modules/products/service";
import { createReceipt, postReceipt, scanReceiptItem } from "@/modules/receiving/service";
import { addOrderItem, createOrder, getOrder, markOrdered, submitOrder } from "@/modules/purchasing/orders";
import { createCondition, endCondition, getConditions, purchaseVolume } from "@/modules/purchasing/conditions";
import { createTestLocations, createTestOrg, productInput, resetDatabase, type TestLocations, type TestOrg } from "../support/fixtures";

let org: TestOrg;
let loc: TestLocations;
const einkauf = () => org.ctx("EINKAUF");
const T0 = new Date("2026-12-10T09:00:00.000Z");

beforeEach(async () => {
  await resetDatabase();
  org = await createTestOrg();
  loc = await createTestLocations(org);
});

/** Zement: Basiseinheit Sack, Einkauf in Paletten zu 40 Sack, Listen-EK 4,25 € beim Lieferanten L1 */
const cement = () => createProduct(org.ctx(), productInput(org, { name: "Zement 25 kg" }));

describe("Einkaufskonditionen", () => {
  it("Staffel und Aktionspreis bestimmen den Bestellpreis nach Menge und Tag; Hinweis auf die nächste Staffel", async () => {
    const p = await cement();
    const L1 = org.suppliers.L1!;
    await createCondition(einkauf(), L1, { kind: "TIER_PRICE", productId: p.id, minQuantity: "80", netPrice: "4,05" }, { now: T0 });
    await createCondition(einkauf(), L1, { kind: "TIER_PRICE", productId: p.id, minQuantity: "400", netPrice: "3.95" }, { now: T0 });
    await createCondition(einkauf(), L1, { kind: "TIER_PRICE", productId: p.id, minQuantity: "0", netPrice: "4.10", validFrom: "2027-01-01", validTo: "2027-01-31" }, { now: T0 });

    const o = await createOrder(einkauf(), { supplierId: L1, deliveryLocationId: loc.OUT }, { now: T0 });
    // 1 Palette = 40 Sack: unter der Staffel → Listen-EK, Hinweis auf Staffel ab 80
    let v = await addOrderItem(einkauf(), o.id, { productId: p.id, orderQuantity: "1" }, { now: T0 });
    expect(v.items[0]).toMatchObject({ quantity: "40.000", unitPrice: "4.2500" });
    expect(v.items[0]!.hints.map((h) => h.code)).toContain("NEXT_TIER");
    expect(v.items[0]!.hints.find((h) => h.code === "NEXT_TIER")!.message).toBe("Staffel: ab 80 gilt 4,05 €.");

    // 2 Paletten = 80 Sack in neuer Bestellung → Staffelpreis
    const o2 = await createOrder(einkauf(), { supplierId: L1, deliveryLocationId: loc.OUT }, { now: T0 });
    v = await addOrderItem(einkauf(), o2.id, { productId: p.id, orderQuantity: "2" }, { now: T0 });
    expect(v.items[0]).toMatchObject({ quantity: "80.000", unitPrice: "4.0500" });
    expect(v.items[0]!.hints.find((h) => h.code === "NEXT_TIER")!.message).toBe("Staffel: ab 400 gilt 3,95 €.");

    // Im Januar gilt zusätzlich der Aktionspreis 4,10 für jede Menge: für 40 Sack günstiger als Liste
    const jan = { now: new Date("2027-01-05T09:00:00Z") };
    const o3 = await createOrder(einkauf(), { supplierId: L1, deliveryLocationId: loc.OUT }, jan);
    v = await addOrderItem(einkauf(), o3.id, { productId: p.id, orderQuantity: "1" }, jan);
    expect(v.items[0]!.unitPrice).toBe("4.1000");

    // Abweichender Handpreis wird gegen den Konditionspreis geprüft
    const o4 = await createOrder(einkauf(), { supplierId: L1, deliveryLocationId: loc.OUT }, { now: T0 });
    v = await addOrderItem(einkauf(), o4.id, { productId: p.id, orderQuantity: "2", unitPrice: "4.25" }, { now: T0 });
    expect(v.items[0]!.hints.find((h) => h.code === "PRICE_DEVIATION")!.message).toBe("Preis weicht vom gültigen Konditionspreis 4,05 € ab.");

    // Beenden: gilt sofort nicht mehr, bestehende Bestellungen behalten ihren Preis
    const c = await getConditions(einkauf(), L1, { now: T0 });
    const tier80 = c.tiers.find((t) => t.minQuantity === "80.000")!;
    await expect(endCondition(einkauf(), L1, tier80.id, { reason: "" })).rejects.toBeInstanceOf(ValidationError);
    const ended = await endCondition(einkauf(), L1, tier80.id, { reason: "Neue Preisliste" }, { now: T0 });
    expect(ended.tiers.find((t) => t.id === tier80.id)).toMatchObject({ state: "ENDED", endReason: "Neue Preisliste", endedByName: "Test EINKAUF" });
    await expect(endCondition(einkauf(), L1, tier80.id, { reason: "x" })).rejects.toBeInstanceOf(ConflictError);
    expect((await getOrder(einkauf(), o2.id)).items[0]!.unitPrice).toBe("4.0500");
    const o5 = await createOrder(einkauf(), { supplierId: L1, deliveryLocationId: loc.OUT }, { now: T0 });
    expect((await addOrderItem(einkauf(), o5.id, { productId: p.id, orderQuantity: "2" }, { now: T0 })).items[0]!.unitPrice).toBe("4.2500");

    expect(await db.auditLog.count({ where: { entityType: "SupplierCondition" } })).toBe(4);
  });

  it("prüft Eingaben, Zuordnung, Dubletten, Rechte und Mandant; der Trigger schützt vor Änderung und Löschung", async () => {
    const p = await cement();
    const L1 = org.suppliers.L1!;
    await expect(createCondition(einkauf(), L1, { kind: "TIER_PRICE", productId: p.id, minQuantity: "10", netPrice: "" })).rejects.toBeInstanceOf(ValidationError);
    await expect(createCondition(einkauf(), L1, { kind: "TIER_PRICE", productId: p.id, minQuantity: "10", netPrice: "4", validFrom: "2027-02-01", validTo: "2027-01-01" })).rejects.toMatchObject({ fieldErrors: { validTo: ["Das Ende liegt vor dem Beginn."] } });
    await expect(createCondition(einkauf(), org.suppliers.L2!, { kind: "TIER_PRICE", productId: p.id, minQuantity: "10", netPrice: "4" })).rejects.toMatchObject({ fieldErrors: { productId: [expect.stringMatching(/nicht zugeordnet/)] } });
    await expect(createCondition(einkauf(), L1, { kind: "BONUS", thresholdAmount: "1000", percent: "0", validFrom: "2026-01-01", validTo: "2026-12-31" })).rejects.toBeInstanceOf(ValidationError);
    await expect(createCondition(einkauf(), L1, { kind: "BONUS", thresholdAmount: "1000", percent: "2" })).rejects.toBeInstanceOf(ValidationError);

    await createCondition(einkauf(), L1, { kind: "TIER_PRICE", productId: p.id, minQuantity: "40", netPrice: "4.10" });
    await expect(createCondition(einkauf(), L1, { kind: "TIER_PRICE", productId: p.id, minQuantity: "40,000", netPrice: "4.00" })).rejects.toMatchObject({ details: { reason: "DUPLICATE_CONDITION" } });
    await createCondition(einkauf(), L1, { kind: "TIER_PRICE", productId: p.id, minQuantity: "40", netPrice: "3.99", validFrom: "2026-12-01", validTo: "2026-12-31" });

    await expect(createCondition(org.ctx("LAGER"), L1, { kind: "BONUS", thresholdAmount: "1", percent: "1", validFrom: "2026-01-01", validTo: "2026-12-31" })).rejects.toBeInstanceOf(ForbiddenError);
    const other = await createTestOrg("Anderer Markt");
    await expect(getConditions(other.ctx(), L1)).rejects.toBeInstanceOf(NotFoundError);

    const row = await db.supplierCondition.findFirstOrThrow({ where: { supplierId: L1, minQuantity: 40, validFrom: null } });
    await expect(db.supplierCondition.update({ where: { id: row.id }, data: { netPrice: "1" } })).rejects.toThrow(/unveränderlich/);
    await expect(db.supplierCondition.delete({ where: { id: row.id } })).rejects.toThrow(/nicht gelöscht/);
  });

  it("Bonusstand aus Wareneingängen zu Bestellpreisen; Stammdaten sieht Konditionen ohne Bezugsvolumen", async () => {
    const p = await cement();
    const L1 = org.suppliers.L1!;
    for (const [t, pct] of [["1000", "1"], ["2000", "2,5"]] as const) {
      await createCondition(einkauf(), L1, { kind: "BONUS", thresholdAmount: t, percent: pct, validFrom: "2026-01-01", validTo: "2026-12-31" });
    }
    // 6 Paletten = 240 Sack à 4,25 € = 1.020 €
    const o = await createOrder(einkauf(), { supplierId: L1, deliveryLocationId: loc.OUT }, { now: T0 });
    await addOrderItem(einkauf(), o.id, { productId: p.id, orderQuantity: "6" }, { now: T0 });
    await submitOrder(einkauf(), o.id, { now: T0 });
    await markOrdered(einkauf(), o.id, { now: T0 });
    const gr = await createReceipt(org.ctx("LAGER"), { supplierId: L1, deliveryNoteNumber: "LS-B", locationId: loc.A, purchaseOrderId: o.id }, { now: T0 });
    await scanReceiptItem(org.ctx("LAGER"), gr.id, { productId: p.id, quantity: "238" });
    await scanReceiptItem(org.ctx("LAGER"), gr.id, { productId: p.id, quantity: "2", damaged: true });
    await postReceipt(org.ctx("LAGER"), gr.id, { now: T0 });

    expect(await purchaseVolume(org.id, L1, "2026-01-01", "2026-12-31")).toBe("1020.00");
    expect(await purchaseVolume(org.id, L1, "2027-01-01", "2027-12-31")).toBe("0.00");
    const c = await getConditions(einkauf(), L1, { now: new Date("2026-12-13T10:00:00Z") });
    expect(c.bonusProgress).toHaveLength(1);
    expect(c.bonusProgress[0]).toMatchObject({ volume: "1020.00", reached: { percent: "1.00" }, expectedBonus: "10.20", next: { percent: "2.50", missing: "980.00" } });
    expect(c.bonuses.map((b) => b.state)).toEqual(["ACTIVE", "ACTIVE"]);

    const lager = await getConditions(org.ctx("STAMMDATEN"), L1);
    expect(lager.bonuses).toHaveLength(2);
    expect(lager.bonusProgress).toEqual([]);
  });
});
