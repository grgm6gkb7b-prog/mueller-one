import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { createProduct } from "@/modules/products/service";
import { createManualPosting, getProductStock } from "@/modules/inventory/service";
import { cancelReceipt, createReceipt, getReceipt, postReceipt, scanReceiptItem, updateReceiptItem } from "@/modules/receiving/service";
import { createSupplier, getSupplier, listSuppliers, updateSupplier } from "@/modules/purchasing/suppliers";
import { updatePurchasingSettings } from "@/modules/purchasing/settings";
import {
  addOrderItem,
  cancelOrder,
  confirmOrder,
  createOrder,
  decideOrder,
  getOrder,
  incomingByProduct,
  listOrders,
  markOrdered,
  removeOrderItem,
  reopenOrder,
  submitOrder,
  updateOrderItem,
} from "@/modules/purchasing/orders";
import { buildSuggestions, createOrdersFromSuggestion } from "@/modules/purchasing/suggestions";
import { createTestLocations, createTestOrg, key, productInput, resetDatabase, type TestLocations, type TestOrg } from "../support/fixtures";

let org: TestOrg;
let loc: TestLocations;
const T0 = new Date("2026-12-10T09:00:00.000Z");

beforeEach(async () => {
  await resetDatabase();
  org = await createTestOrg();
  loc = await createTestLocations(org);
});

async function product(overrides: Record<string, unknown> = {}) {
  return createProduct(org.ctx(), productInput(org, overrides));
}
const opening = (productId: string, quantity: string, locationId = loc.OUT) =>
  createManualPosting(org.ctx(), { type: "OPENING_BALANCE", idempotencyKey: key("ob"), productId, locationId, quantity });

async function orderedCement() {
  const cement = await product({ name: "Zement 25 kg" });
  const o = await createOrder(org.ctx("EINKAUF"), { supplierId: org.suppliers.L1, deliveryLocationId: loc.OUT, expectedDeliveryDate: "2026-12-15" }, { now: T0 });
  await addOrderItem(org.ctx("EINKAUF"), o.id, { productId: cement.id, orderQuantity: "2" });
  await submitOrder(org.ctx("EINKAUF"), o.id, { now: T0 });
  await markOrdered(org.ctx("EINKAUF"), o.id, { now: T0 });
  return { cement, order: await getOrder(org.ctx(), o.id) };
}

describe("Lieferantenstamm", () => {
  it("legt an, ändert mit Versionsprüfung und protokolliert feldweise", async () => {
    const s = await createSupplier(org.ctx("EINKAUF"), { supplierNumber: "L9", name: "Holz Nord", orderEmail: "bestellung@holz-nord.invalid", minOrderValue: "250", freeFreightFrom: "500,00", leadTimeDays: "4", country: "de" });
    expect(s).toMatchObject({ supplierNumber: "L9", country: "DE", minOrderValue: "250", freeFreightFrom: "500", leadTimeDays: 4, isActive: true, version: 1 });
    await expect(createSupplier(org.ctx(), { supplierNumber: "l9", name: "Doppelt" })).rejects.toBeInstanceOf(ValidationError);
    await expect(createSupplier(org.ctx(), { supplierNumber: "L10", name: "X", gln: "123" })).rejects.toThrow(ValidationError);
    await expect(createSupplier(org.ctx("LAGER"), { supplierNumber: "L11", name: "X" })).rejects.toBeInstanceOf(ForbiddenError);

    const u = await updateSupplier(org.ctx(), s.id, { ...s, paymentTerms: "30 Tage netto", version: 1 });
    expect(u.version).toBe(2);
    await expect(updateSupplier(org.ctx(), s.id, { ...s, name: "Veraltet", version: 1 })).rejects.toBeInstanceOf(ConflictError);
    const detail = await getSupplier(org.ctx(), s.id);
    expect(detail.history[0]).toMatchObject({ action: "UPDATE", changes: { paymentTerms: { old: null, new: "30 Tage netto" } } });
    expect((await listSuppliers(org.ctx(), { q: "holz" })).map((x) => x.supplierNumber)).toEqual(["L9"]);
  });

  it("deaktiviert keinen Lieferanten mit offenen Bestellungen", async () => {
    const o = await createOrder(org.ctx(), { supplierId: org.suppliers.L1, deliveryLocationId: loc.A });
    const s = await getSupplier(org.ctx(), org.suppliers.L1);
    await expect(updateSupplier(org.ctx(), s.id, { ...s, isActive: false, version: s.version })).rejects.toThrow(/offene Bestellung/);
    await cancelOrder(org.ctx(), o.id, { reason: "Test" });
    expect((await updateSupplier(org.ctx(), s.id, { ...s, isActive: false, version: s.version })).isActive).toBe(false);
  });
});

describe("Bestellung", () => {
  it("rechnet Einkaufseinheiten um, übernimmt Konditionen und prüft Mengen", async () => {
    const cement = await product({ name: "Zement 25 kg", suppliers: [{ supplierId: org.suppliers.L1, supplierArticleNumber: "Z-25", isPreferred: true, listPurchasePrice: "4.25", minOrderQuantity: "80", leadTimeDays: 3 }] });
    const blocked = await product({ name: "Gesperrt" });
    await db.product.update({ where: { id: blocked.id }, data: { status: "BLOCKED" } });
    const o = await createOrder(org.ctx("EINKAUF"), { supplierId: org.suppliers.L1, deliveryLocationId: loc.OUT }, { now: T0 });
    expect(o).toMatchObject({ status: "DRAFT", number: "BE-2026-00001", source: "MANUAL" });

    // Ohne Einheit: Einkaufseinheit Palette (1 PAL = 40 Sack), Preis aus den Konditionen
    await expect(addOrderItem(org.ctx("EINKAUF"), o.id, { productId: cement.id, orderQuantity: "1,5" })).rejects.toThrow(/„PAL“ erlaubt nur ganze Mengen/);
    let v = await addOrderItem(org.ctx("EINKAUF"), o.id, { productId: cement.id, orderQuantity: "1" });
    expect(v.items[0]).toMatchObject({ orderUnit: "PAL", orderQuantity: "1.000", quantity: "40.000", unitPrice: "4.2500", value: "170.00", supplierArticleNumber: "Z-25" });
    expect(v.items[0].hints.map((h) => h.code)).toEqual(["BELOW_MOQ"]);
    await expect(addOrderItem(org.ctx("EINKAUF"), o.id, { productId: cement.id, orderQuantity: "1" })).rejects.toThrow(/bereits in Position 1/);
    await expect(addOrderItem(org.ctx("EINKAUF"), o.id, { productId: blocked.id, orderQuantity: "1" })).rejects.toThrow(/gesperrt/);

    const sack = v.items[0].unitOptions.find((u) => u.code === "SACK")!.id;
    await expect(updateOrderItem(org.ctx("EINKAUF"), o.id, v.items[0].id, { orderQuantity: "0,5", orderUnitId: sack, unitPrice: "4.25" })).rejects.toThrow(/nur ganze Mengen/);
    expect((await updateOrderItem(org.ctx("EINKAUF"), o.id, v.items[0].id, { orderQuantity: "50", orderUnitId: sack, unitPrice: "4.25" })).items[0].hints.map((h) => h.code)).toEqual(["BELOW_MOQ", "NOT_PACK_MULTIPLE"]);
    v = await updateOrderItem(org.ctx("EINKAUF"), o.id, v.items[0].id, { orderQuantity: "2", orderUnitId: v.items[0].orderUnitId, unitPrice: "4,10" });
    expect(v.items[0]).toMatchObject({ quantity: "80.000", value: "328.00" });
    expect(v.items[0].hints.map((h) => h.code)).toEqual(["PRICE_DEVIATION"]);
    expect(v.totals).toMatchObject({ lines: 1, value: "328.00" });
    expect(v.history.map((h) => h.action)).toEqual(expect.arrayContaining(["CREATE", "ITEM_ADD", "ITEM_UPDATE"]));

    // Lager darf Bestellungen sehen, aber nicht anlegen
    await expect(createOrder(org.ctx("LAGER"), { supplierId: org.suppliers.L1, deliveryLocationId: loc.A })).rejects.toBeInstanceOf(ForbiddenError);
    expect((await getOrder(org.ctx("LAGER"), o.id)).number).toBe(o.number);
    await expect(getOrder(org.ctx("VERKAUF"), o.id)).rejects.toBeInstanceOf(ForbiddenError);

    const empty = await createOrder(org.ctx("EINKAUF"), { supplierId: org.suppliers.L1, deliveryLocationId: loc.OUT });
    await expect(submitOrder(org.ctx("EINKAUF"), empty.id)).rejects.toThrow(/keine Positionen/);
  });

  it("gibt unter der Schwelle automatisch frei und verlangt darüber eine zweite Person", async () => {
    await updatePurchasingSettings(org.ctx(), { approvalThreshold: "1000", demandWindowDays: 90 });
    const drill = await product({ name: "Bohrschrauber", baseUnitId: org.units.STK, salesUnitId: org.units.STK, purchaseUnitId: org.units.STK, purchaseUnitFactor: "1", suppliers: [{ supplierId: org.suppliers.L1, supplierArticleNumber: "BS", isPreferred: true, listPurchasePrice: "80", minOrderQuantity: null, leadTimeDays: 5 }] });
    const small = await createOrder(org.ctx("EINKAUF"), { supplierId: org.suppliers.L1, deliveryLocationId: loc.A });
    await addOrderItem(org.ctx("EINKAUF"), small.id, { productId: drill.id, orderQuantity: "5" });
    expect(await submitOrder(org.ctx("EINKAUF"), small.id, { now: T0 })).toMatchObject({ status: "APPROVED", approvalRequired: false, approvedByName: "automatisch (unter Freigabeschwelle)" });
    // Positionen sind nach dem Übermitteln unveränderlich – auch direkt in der Datenbank
    await expect(addOrderItem(org.ctx("EINKAUF"), small.id, { productId: drill.id, orderQuantity: "1" })).rejects.toThrow(/nicht mehr bearbeitet/);
    await expect(db.$executeRaw`UPDATE purchase_order_items SET quantity = 99, order_quantity = 99 WHERE order_id = ${small.id}::uuid`).rejects.toThrow(/unveränderlich/);
    await expect(db.$executeRaw`DELETE FROM purchase_orders WHERE id = ${small.id}::uuid`).rejects.toThrow(/nicht gelöscht/);
    await expect(db.$executeRaw`UPDATE purchase_orders SET status = 'RECEIVED' WHERE id = ${small.id}::uuid`).rejects.toThrow(/Unzulässiger Statuswechsel/);

    const big = await createOrder(org.ctx("EINKAUF"), { supplierId: org.suppliers.L1, deliveryLocationId: loc.A });
    await addOrderItem(org.ctx("EINKAUF"), big.id, { productId: drill.id, orderQuantity: "20" });
    expect((await getOrder(org.ctx(), big.id)).warnings.map((w) => w.code)).toContain("APPROVAL_NEEDED");
    expect(await submitOrder(org.ctx("EINKAUF"), big.id, { now: T0 })).toMatchObject({ status: "PENDING_APPROVAL", approvalRequired: true, submittedByName: "Test EINKAUF" });
    await expect(markOrdered(org.ctx("EINKAUF"), big.id)).rejects.toThrow(/erst freigegeben/);
    await expect(decideOrder(org.ctx("EINKAUF"), big.id, { decision: "APPROVE" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(decideOrder(org.ctx("MARKTLEITUNG"), big.id, { decision: "REJECT" })).rejects.toThrow(ValidationError);
    const rejected = await decideOrder(org.ctx("MARKTLEITUNG"), big.id, { decision: "REJECT", comment: "Bitte nur 12 Stück" });
    expect(rejected).toMatchObject({ status: "DRAFT", rejectionComment: "Bitte nur 12 Stück", submittedById: null });
    await updateOrderItem(org.ctx("EINKAUF"), big.id, rejected.items[0].id, { orderQuantity: "13", orderUnitId: rejected.items[0].orderUnitId, unitPrice: "80" });
    await submitOrder(org.ctx("EINKAUF"), big.id, { now: T0 });
    // Vier-Augen-Prinzip: eigene Bestellung nicht selbst freigeben (Dienst und Datenbank)
    const adminOrder = await createOrder(org.ctx(), { supplierId: org.suppliers.L1, deliveryLocationId: loc.A });
    await addOrderItem(org.ctx(), adminOrder.id, { productId: drill.id, orderQuantity: "20" });
    await submitOrder(org.ctx(), adminOrder.id);
    await expect(decideOrder(org.ctx(), adminOrder.id, { decision: "APPROVE" })).rejects.toThrow(/Vier-Augen-Prinzip/);
    await expect(db.$executeRaw`UPDATE purchase_orders SET status = 'APPROVED', approved_at = now(), approved_by_id = submitted_by_id WHERE id = ${adminOrder.id}::uuid`).rejects.toThrow(/purchase_orders_four_eyes/);
    expect((await reopenOrder(org.ctx(), adminOrder.id)).status).toBe("DRAFT");

    const approved = await decideOrder(org.ctx("MARKTLEITUNG"), big.id, { decision: "APPROVE", comment: "ok" });
    expect(approved).toMatchObject({ status: "APPROVED", approvedByName: "Test MARKTLEITUNG" });
    await expect(decideOrder(org.ctx("MARKTLEITUNG"), big.id, { decision: "APPROVE" })).rejects.toBeInstanceOf(ConflictError);
    expect((await markOrdered(org.ctx("EINKAUF"), big.id, { now: T0 })).status).toBe("ORDERED");
    const confirmed = await confirmOrder(org.ctx("EINKAUF"), big.id, { confirmationNumber: "AB-555", confirmedDeliveryDate: "2026-12-12" });
    expect(confirmed).toMatchObject({ confirmationNumber: "AB-555", dueDate: "2026-12-12" });
    expect((await getOrder(org.ctx(), big.id, { now: new Date("2026-12-13T10:00:00Z") })).overdue).toBe(true);
    const list = await listOrders(org.ctx(), { status: "OVERDUE" }, { now: new Date("2026-12-13T10:00:00Z") });
    expect(list.items.map((x) => x.id)).toEqual([big.id]);
    expect(list.counts).toMatchObject({ TO_SEND: 1, IN_DELIVERY: 1, OVERDUE: 1, DRAFT: 1 });
  });

  it("bucht Teil- und Restlieferung gegen die Bestellung, Zulauf und Storno inklusive", async () => {
    const { cement, order } = await orderedCement();
    const foreign = await product({ name: "Nicht bestellt", suppliers: [] });
    expect(order).toMatchObject({ status: "ORDERED", totals: { value: "340.00" } });
    expect((await incomingByProduct(org.id)).get(cement.id)).toMatchObject({ quantity: "80.000", nextDate: "2026-12-15" });
    expect((await getProductStock(org.ctx(), cement.id)).incoming).toMatchObject({ quantity: "80.000" });

    // Wareneingang mit Bestellbezug: Positionen und Sollmengen aus der Bestellung
    const r1 = await createReceipt(org.ctx("LAGER"), { supplierId: org.suppliers.L1, deliveryNoteNumber: "LS-1", locationId: loc.A, purchaseOrderId: order.id });
    expect(r1).toMatchObject({ purchaseOrderReference: order.number, purchaseOrder: { id: order.id } });
    expect(r1.items).toHaveLength(1);
    expect(r1.items[0]).toMatchObject({ productId: cement.id, expectedQuantity: "80.000", receivedQuantity: "0.000", onOrder: true, locationCode: "Außen-10" });
    await expect(createReceipt(org.ctx("LAGER"), { supplierId: org.suppliers.L1, deliveryNoteNumber: "LS-1b", locationId: loc.A, purchaseOrderId: order.id })).rejects.toThrow(/bereits ein Wareneingang in Erfassung/);
    await expect(createReceipt(org.ctx("LAGER"), { supplierId: org.suppliers.L2, deliveryNoteNumber: "LS-x", locationId: loc.A, purchaseOrderId: order.id })).rejects.toThrow(ValidationError);
    await expect(cancelOrder(org.ctx("EINKAUF"), order.id, { reason: "x" })).rejects.toThrow(/in Erfassung/);

    const gtin = (await db.productBarcode.findFirstOrThrow({ where: { productId: cement.id, isPrimary: true } })).code;
    await scanReceiptItem(org.ctx("LAGER"), r1.id, { code: gtin, quantity: "28" });
    await scanReceiptItem(org.ctx("LAGER"), r1.id, { code: gtin, quantity: "2", damaged: true });
    const extra = await scanReceiptItem(org.ctx("LAGER"), r1.id, { productId: foreign.id, quantity: "1" });
    expect(extra.item).toMatchObject({ isUnexpected: true, onOrder: false });
    expect(extra.message).toMatch(/nicht bestellt/);
    await updateReceiptItem(org.ctx("LAGER"), r1.id, extra.item.id, { expectedQuantity: null, receivedQuantity: "1", damagedQuantity: "0", locationId: loc.A, rejected: true, note: "nicht bestellt" });
    const draft = await getReceipt(org.ctx(), r1.id);
    expect(draft.differences.map((d) => d.kind).sort()).toEqual(["DAMAGED", "REJECTED", "UNDER"]);
    expect(draft.differences.find((d) => d.kind === "UNDER")!.message).toMatch(/weniger geliefert als bestellt.*Rest bleibt/);

    // Gleichzeitig buchen: genau eine Fortschreibung der Bestellung
    await Promise.all([postReceipt(org.ctx("LAGER"), r1.id), postReceipt(org.ctx("LAGER"), r1.id)]);
    let o = await getOrder(org.ctx(), order.id);
    expect(o).toMatchObject({ status: "PARTIALLY_RECEIVED" });
    expect(o.items[0]).toMatchObject({ receivedQuantity: "30.000", openQuantity: "50.000" });
    expect(o.receipts.map((r) => r.number)).toEqual([r1.number]);
    expect((await incomingByProduct(org.id)).get(cement.id)?.quantity).toBe("50.000");

    // Restlieferung
    const r2 = await createReceipt(org.ctx("LAGER"), { supplierId: org.suppliers.L1, deliveryNoteNumber: "LS-2", locationId: loc.A, purchaseOrderId: order.id });
    expect(r2.items[0].expectedQuantity).toBe("50.000");
    await scanReceiptItem(org.ctx("LAGER"), r2.id, { code: gtin, quantity: "50" });
    await postReceipt(org.ctx("LAGER"), r2.id);
    o = await getOrder(org.ctx(), order.id);
    expect(o).toMatchObject({ status: "RECEIVED", totals: { openValue: "0.00" } });
    expect(await incomingByProduct(org.id)).toEqual(new Map());
    await expect(createReceipt(org.ctx("LAGER"), { supplierId: org.suppliers.L1, deliveryNoteNumber: "LS-3", locationId: loc.A, purchaseOrderId: order.id })).rejects.toThrow(/Vollständig geliefert/);

    // Storno der Restlieferung öffnet die Bestellung wieder
    await cancelReceipt(org.ctx(), r2.id, { reason: "Falsch gebucht" });
    o = await getOrder(org.ctx(), order.id);
    expect(o).toMatchObject({ status: "PARTIALLY_RECEIVED" });
    expect(o.items[0].receivedQuantity).toBe("30.000");
    expect(o.history.map((h) => h.action)).toEqual(expect.arrayContaining(["RECEIPT_POSTED", "RECEIPT_REVERSED"]));

    // Rest stornieren: Bestellung wird abgeschlossen, Zulauf entfällt
    const closed = await cancelOrder(org.ctx("EINKAUF"), order.id, { reason: "Lieferant liefert nicht mehr" });
    expect(closed).toMatchObject({ status: "CLOSED", closeReason: "Lieferant liefert nicht mehr" });
    expect(await incomingByProduct(org.id)).toEqual(new Map());
  });

  it("storniert eine übermittelte Bestellung ohne Lieferung und trennt Mandanten", async () => {
    const { order } = await orderedCement();
    expect((await cancelOrder(org.ctx("EINKAUF"), order.id, { reason: "doppelt" })).status).toBe("CANCELLED");
    await expect(cancelOrder(org.ctx("EINKAUF"), order.id, { reason: "nochmal" })).rejects.toBeInstanceOf(ConflictError);
    const other = await createTestOrg("Fremdmarkt");
    await expect(getOrder(other.ctx(), order.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(removeOrderItem(other.ctx(), order.id, order.items[0].id)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("Bestellvorschlag", () => {
  it("schlägt nach Bestellpunktverfahren vor, rundet auf Paletten und berücksichtigt den Zulauf", async () => {
    const cement = await product({ name: "Zement 25 kg" }); // min 40, Ziel 200, Palette 40, Lieferant L1
    const bits = await product({ name: "Bits", baseUnitId: org.units.STK, salesUnitId: org.units.STK, purchaseUnitId: org.units.STK, purchaseUnitFactor: "1", minStock: null, safetyStock: "5", targetStock: null, suppliers: [{ supplierId: org.suppliers.L2, supplierArticleNumber: "B-1", isPreferred: true, listPurchasePrice: "2", minOrderQuantity: "10", leadTimeDays: 10 }] });
    const enough = await product({ name: "Genug da" });
    const orphan = await product({ name: "Ohne Lieferant", suppliers: [] });
    await opening(cement.id, "18");
    await opening(bits.id, "50", loc.A);
    await opening(enough.id, "150");
    // Absatz: 45 Bits in 90 Tagen → 0,5 je Tag
    await createManualPosting(org.ctx(), { type: "SALE", idempotencyKey: key("sale"), productId: bits.id, locationId: loc.A, quantity: "45" });

    let r = await buildSuggestions(org.ctx("EINKAUF"));
    const line = (id: string) => r.groups.flatMap((g) => g.lines).find((l) => l.productId === id);
    expect(line(enough.id)).toBeUndefined();
    expect(line(cement.id)).toMatchObject({ free: "18.000", need: "182.000", quantity: "200.000", purchaseUnit: { code: "PAL", factor: "40" }, unitPrice: "4.2500", value: "850.00", urgent: true });
    // Meldebestand aus Sicherheitsbestand + Tagesbedarf × Lieferzeit = 5 + 0,5 × 10 = 10 → bestellt auf 20, MOQ 10
    expect(line(bits.id)).toMatchObject({ free: "5.000", dailyDemand: "0.500", reorderPoint: "10.000", target: "20.000", quantity: "15.000" });
    expect(r.groups.find((g) => g.supplier === null)?.lines.map((l) => l.productId)).toEqual([orphan.id]);
    expect(r.counts).toMatchObject({ withoutSupplier: 1 });

    const created = await createOrdersFromSuggestion(org.ctx("EINKAUF"), { lines: [{ productId: cement.id, supplierId: org.suppliers.L1, quantity: "200" }, { productId: bits.id, supplierId: org.suppliers.L2, quantity: "15" }], deliveryLocationId: loc.OUT }, { now: T0 });
    expect(created.map((c) => c.lines)).toEqual([1, 1]);
    const o = await getOrder(org.ctx(), created[0].id);
    expect(o).toMatchObject({ source: "SUGGESTION", status: "DRAFT", expectedDeliveryDate: "2026-12-13" });
    expect(o.items[0]).toMatchObject({ orderUnit: "PAL", orderQuantity: "5.000", quantity: "200.000" });

    // Doppelt übernehmen wird abgewiesen, auch gleichzeitig
    await expect(createOrdersFromSuggestion(org.ctx("EINKAUF"), { lines: [{ productId: cement.id, supplierId: org.suppliers.L1, quantity: "200" }] })).rejects.toThrow(/Bereits in einer offenen Bestellung/);
    r = await buildSuggestions(org.ctx("EINKAUF"));
    expect(line(cement.id)?.planned.map((p) => p.number)).toEqual([o.number]);
    const twice = await Promise.allSettled([1, 2].map(() => createOrdersFromSuggestion(org.ctx("EINKAUF"), { lines: [{ productId: enough.id, supplierId: org.suppliers.L1, quantity: "40" }] })));
    expect(twice.filter((x) => x.status === "fulfilled")).toHaveLength(1);

    // Freigegebene Bestellung zählt als Zulauf: kein neuer Vorschlag mehr
    await submitOrder(org.ctx("EINKAUF"), o.id);
    r = await buildSuggestions(org.ctx("EINKAUF"));
    expect(line(cement.id)).toBeUndefined();
  });
});
