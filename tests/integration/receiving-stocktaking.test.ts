import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { ConflictError, ForbiddenError, StockLockedError, ValidationError } from "@/server/errors";
import { createProduct } from "@/modules/products/service";
import { loadPriceLists } from "@/modules/pricing/data";
import { proposePrice } from "@/modules/pricing/service";
import { ensureDefaultTemplate } from "@/modules/labels/service";
import { createManualPosting, getProductStock } from "@/modules/inventory/service";
import { createReservation, closeReservation } from "@/modules/inventory/reservations";
import { updateInventorySettings } from "@/modules/inventory/settings";
import { cancelReceipt, completePutaway, createReceipt, getReceipt, listOpenPutaway, postReceipt, removeReceiptItem, scanReceiptItem, updateReceiptItem } from "@/modules/receiving/service";
import { cancelSession, createSession, getSession, postSession, recordCount, requestRecount } from "@/modules/stocktaking/service";
import { createTestLocations, createTestOrg, key, productInput, resetDatabase, type TestLocations, type TestOrg } from "../support/fixtures";

let org: TestOrg;
let loc: TestLocations;
const T0 = new Date("2026-12-08T10:00:00.000Z");

beforeEach(async () => {
  await resetDatabase();
  org = await createTestOrg();
  loc = await createTestLocations(org);
});

async function product(overrides: Record<string, unknown> = {}) {
  return createProduct(org.ctx(), productInput(org, overrides));
}
const totals = async (id: string) => (await getProductStock(org.ctx(), id)).totals;
const settings = (patch: Record<string, unknown>) =>
  updateInventorySettings(org.ctx(), { negativeStockPolicy: "WARN", receiptLabelMode: "NEW_ITEMS", auditApprovalThreshold: "500", defaultReceivingLocationId: null, ...patch });

async function receipt(deliveryNoteNumber = "LS-4711") {
  return createReceipt(org.ctx("LAGER"), { supplierId: org.suppliers.L1, deliveryNoteNumber, deliveryNoteDate: "2026-12-07", locationId: loc.A });
}

describe("Wareneingang", () => {
  it("Scannen, Differenzen, Buchung, Einräumaufträge und Preisschilder", async () => {
    await ensureDefaultTemplate(org.id, { userId: "seed", userName: "Seed" });
    const centralId = (await loadPriceLists(org.id)).central.id;
    const cement = await product({ name: "Zement 25 kg", defaultLocation: "Außen-10" });
    const drill = await product({ name: "Bohrschrauber", suppliers: [{ supplierId: org.suppliers.L1, supplierArticleNumber: "BS-18", isPreferred: true, listPurchasePrice: "60", minOrderQuantity: null, leadTimeDays: 5 }] });
    const foreign = await product({ name: "Gartenschlauch", suppliers: [{ supplierId: org.suppliers.L2, supplierArticleNumber: "GS-1", isPreferred: true, listPurchasePrice: "5", minOrderQuantity: null, leadTimeDays: 5 }] });
    await proposePrice(org.ctx(), cement.id, { priceListId: centralId, type: "REGULAR", grossPrice: "7.49" }, { now: T0 });

    const r = await receipt();
    expect(r).toMatchObject({ status: "DRAFT", number: expect.stringMatching(/^WE-\d{4}-00001$/) });
    // Lieferschein darf nur einmal erfasst werden
    const dup = await receipt(" ls-4711 ").catch((e) => e);
    expect(dup).toBeInstanceOf(ConflictError);
    expect((dup as ConflictError).details).toMatchObject({ reason: "DUPLICATE_DELIVERY_NOTE", receiptId: r.id });

    const gtin = (await db.productBarcode.findFirstOrThrow({ where: { productId: cement.id, isPrimary: true } })).code;
    for (let i = 0; i < 3; i++) await scanReceiptItem(org.ctx("LAGER"), r.id, { code: gtin, quantity: "10" });
    const s = await scanReceiptItem(org.ctx("LAGER"), r.id, { code: gtin, quantity: "2", damaged: true });
    expect(s.item).toMatchObject({ receivedQuantity: "30.000", damagedQuantity: "2.000", scanCount: 4, locationCode: "Außen-10", isUnexpected: false });
    const bySupplierNumber = await scanReceiptItem(org.ctx("LAGER"), r.id, { code: "BS-18", quantity: "2" });
    expect(bySupplierNumber.product.id).toBe(drill.id);
    const wrong = await scanReceiptItem(org.ctx("LAGER"), r.id, { productId: foreign.id, quantity: "5" });
    expect(wrong.item.isUnexpected).toBe(true);
    await expect(scanReceiptItem(org.ctx("LAGER"), r.id, { code: "0000000000000" })).rejects.toThrow(/Unbekannter Code/);
    await expect(scanReceiptItem(org.ctx("LAGER"), r.id, { code: gtin, quantity: "0,5" })).rejects.toThrow(/nur ganze Mengen/);

    // Lieferscheinmengen eintragen, Falschlieferung zurückweisen
    const cementItem = (await getReceipt(org.ctx(), r.id)).items.find((i) => i.productId === cement.id)!;
    await updateReceiptItem(org.ctx("LAGER"), r.id, cementItem.id, { expectedQuantity: "40", receivedQuantity: "30", damagedQuantity: "2", locationId: cementItem.locationId });
    const drillItem = (await getReceipt(org.ctx(), r.id)).items.find((i) => i.productId === drill.id)!;
    await updateReceiptItem(org.ctx("LAGER"), r.id, drillItem.id, { expectedQuantity: "1", receivedQuantity: "2", damagedQuantity: "0", locationId: loc.B });
    await updateReceiptItem(org.ctx("LAGER"), r.id, wrong.item.id, { expectedQuantity: null, receivedQuantity: "5", damagedQuantity: "0", locationId: loc.A, rejected: true, note: "nicht bestellt" });

    const draft = await getReceipt(org.ctx(), r.id);
    expect(draft.differences.map((d) => d.kind).sort()).toEqual(["DAMAGED", "OVER", "REJECTED", "UNDER"]);

    // Gleichzeitig mehrfach buchen → genau eine Buchung
    const results = await Promise.all([postReceipt(org.ctx("LAGER"), r.id), postReceipt(org.ctx("LAGER"), r.id), postReceipt(org.ctx("LAGER"), r.id)]);
    expect(results.filter((x) => !x.replayed)).toHaveLength(1);
    expect(await db.stockPosting.count({ where: { sourceType: "GoodsReceipt", sourceId: r.id } })).toBe(1);
    const posted = await postReceipt(org.ctx("LAGER"), r.id);
    expect(posted).toMatchObject({ status: "POSTED", replayed: true });

    expect(await totals(cement.id)).toMatchObject({ book: "32.000", UNRESTRICTED: "30.000", DAMAGED: "2.000" });
    expect(await totals(drill.id)).toMatchObject({ book: "2.000" });
    expect(await totals(foreign.id)).toMatchObject({ book: "0.000" });
    expect(posted.putaway.map((p) => [p.articleNumber, p.locationCode, p.quantity]).sort()).toEqual(
      [
        [cement.fields.articleNumber, "Außen-10", "30.000"],
        [drill.fields.articleNumber, "B-01", "2.000"],
      ].sort(),
    );
    // Preisschild nur für den Artikel mit Preis; der Bohrschrauber hat keinen Preis → im Protokoll
    expect(posted.labelJob).toMatchObject({ status: "OPEN", labelCount: 1 });
    expect(posted.differences.find((d) => d.kind === "NO_LABEL")?.productId).toBe(drill.id);
    const job = await db.labelPrintJob.findUniqueOrThrow({ where: { id: posted.labelJob!.id } });
    expect(job).toMatchObject({ source: "GOODS_RECEIPT", goodsReceiptId: r.id });

    // Gebuchte Belege sind unveränderlich
    await expect(updateReceiptItem(org.ctx(), r.id, cementItem.id, { expectedQuantity: "40", receivedQuantity: "1", damagedQuantity: "0", locationId: loc.A })).rejects.toBeInstanceOf(ConflictError);
    await expect(db.goodsReceiptItem.update({ where: { id: cementItem.id }, data: { receivedQuantity: "99" } })).rejects.toThrow(/unveränderlich/);
    await expect(db.goodsReceipt.delete({ where: { id: r.id } })).rejects.toThrow(/nicht gelöscht/);

    // Einräumen bestätigen
    const tasks = await listOpenPutaway(org.ctx("LAGER"));
    await completePutaway(org.ctx("LAGER"), tasks[0].id);
    expect(await listOpenPutaway(org.ctx("LAGER"))).toHaveLength(1);

    // Zweiter Wareneingang: Zement ist nicht mehr neu → kein Preisschild
    const r2 = await receipt("LS-4712");
    await scanReceiptItem(org.ctx("LAGER"), r2.id, { code: gtin, quantity: "5" });
    expect((await postReceipt(org.ctx("LAGER"), r2.id)).labelJob).toBeNull();
  });

  it("storniert gebuchte Wareneingänge per Gegenbuchung, verwirft Entwürfe", async () => {
    const p = await product();
    const r = await receipt();
    await scanReceiptItem(org.ctx(), r.id, { productId: p.id, quantity: "10" });
    await postReceipt(org.ctx(), r.id);
    await expect(cancelReceipt(org.ctx("LAGER"), r.id, { reason: "Falscher Lieferant" })).rejects.toBeInstanceOf(ForbiddenError);
    const c = await cancelReceipt(org.ctx(), r.id, { reason: "Falscher Lieferant" });
    expect(c).toMatchObject({ status: "CANCELLED", cancelReason: "Falscher Lieferant" });
    expect(c.putaway.every((t) => t.status === "DONE")).toBe(true);
    expect((await totals(p.id)).book).toBe("0.000");
    // Nach dem Storno darf derselbe Lieferschein neu erfasst werden
    const again = await receipt();
    await scanReceiptItem(org.ctx(), again.id, { productId: p.id, quantity: "1" });
    await removeReceiptItem(org.ctx(), again.id, (await getReceipt(org.ctx(), again.id)).items[0].id);
    await expect(postReceipt(org.ctx(), again.id)).rejects.toBeInstanceOf(ValidationError);
    expect((await cancelReceipt(org.ctx("LAGER"), again.id, { reason: "Doppelt" })).status).toBe("CANCELLED");
  });

  it("verweigert das Storno, wenn die Ware schon verkauft ist und negative Bestände gesperrt sind", async () => {
    await settings({ negativeStockPolicy: "BLOCK" });
    const p = await product({ defaultLocation: null });
    const r = await receipt();
    await scanReceiptItem(org.ctx(), r.id, { productId: p.id, quantity: "3" });
    await postReceipt(org.ctx(), r.id);
    await createManualPosting(org.ctx(), { idempotencyKey: key(), type: "SALE", productId: p.id, locationId: loc.A, quantity: "2" });
    await expect(cancelReceipt(org.ctx(), r.id, { reason: "x" })).rejects.toThrow(/Nicht genügend Bestand/);
    expect((await getReceipt(org.ctx(), r.id)).status).toBe("POSTED");
  });
});

describe("Inventur", () => {
  async function stocked(qty: string, locationId = loc.A, overrides: Record<string, unknown> = {}) {
    const p = await product(overrides);
    await createManualPosting(org.ctx(), { idempotencyKey: key(), type: "OPENING_BALANCE", productId: p.id, locationId, quantity: qty });
    return p;
  }

  it("Blindzählung, Stichtag, Buchungssperre, Nachzählung und Differenzbuchung", async () => {
    const a = await stocked("10");
    const b = await stocked("5", loc.B);
    const outside = await stocked("7", loc.OUT);
    const found = await product({ name: "Gefundener Artikel" });
    const s = await createSession(org.ctx("MARKTLEITUNG"), { title: "Jahresinventur VK", kind: "FULL", warehouseId: loc.warehouseId });
    expect(s).toMatchObject({ status: "COUNTING", itemCount: 2, blind: true });

    // Gesperrt: Buchungen auf Lagerplätze der Inventur; andere Lager bleiben frei
    await expect(createManualPosting(org.ctx(), { idempotencyKey: key(), type: "SALE", productId: a.id, locationId: loc.A, quantity: "1" })).rejects.toBeInstanceOf(StockLockedError);
    await createManualPosting(org.ctx(), { idempotencyKey: key(), type: "SALE", productId: outside.id, locationId: loc.OUT, quantity: "1" });
    // Reservieren bleibt möglich (Buchbestand unverändert), die Ausgabe nicht
    const res = await createReservation(org.ctx(), { idempotencyKey: key(), productId: a.id, locationId: loc.A, quantity: "1", reference: "Kunde" });
    await expect(closeReservation(org.ctx(), res.id, { action: "CONSUME" })).rejects.toBeInstanceOf(StockLockedError);
    await closeReservation(org.ctx(), res.id, { action: "RELEASE" });
    // Überschneidende Inventur nicht möglich
    await expect(createSession(org.ctx(), { title: "Doppelt", kind: "PARTIAL", warehouseId: loc.warehouseId, locationIds: [loc.A] })).rejects.toBeInstanceOf(ConflictError);

    // Blind: Zählende sehen keinen Buchbestand
    const blind = await getSession(org.ctx("LAGER"), s.id);
    expect(blind.canSeeBook).toBe(false);
    expect(blind.items.every((i) => i.bookQuantity === null && i.difference === null)).toBe(true);
    expect(blind.totals.differenceValue).toBeNull();

    const gtinA = (await db.productBarcode.findFirstOrThrow({ where: { productId: a.id } })).code;
    await recordCount(org.ctx("LAGER"), s.id, { code: gtinA, locationId: loc.A, quantity: "6" });
    await recordCount(org.ctx("LAGER"), s.id, { code: gtinA, locationId: loc.A, quantity: "2", mode: "ADD" });
    const c = await recordCount(org.ctx("LAGER"), s.id, { productId: found.id, locationId: loc.C, quantity: "3" });
    expect(c).toMatchObject({ added: true, countedQuantity: "3.000" });
    await expect(recordCount(org.ctx("LAGER"), s.id, { productId: a.id, locationId: loc.OUT, quantity: "1" })).rejects.toThrow(/gehört nicht zu dieser Inventur/);

    // Auswertung: nicht gezählte Position verhindert die Buchung
    await expect(postSession(org.ctx(), s.id, {})).rejects.toBeInstanceOf(ValidationError);
    const review = await getSession(org.ctx("MARKTLEITUNG"), s.id);
    const itemA = review.items.find((i) => i.productId === a.id)!;
    expect(itemA).toMatchObject({ bookQuantity: "10.000", countedQuantity: "8.000", difference: "-2.000" });
    // Nachzählung anfordern
    await requestRecount(org.ctx(), s.id, { itemIds: [itemA.id] });
    await expect(requestRecount(org.ctx("LAGER"), s.id, { itemIds: [itemA.id] })).rejects.toBeInstanceOf(ForbiddenError);
    await recordCount(org.ctx("LAGER"), s.id, { productId: a.id, locationId: loc.A, quantity: "9" });
    expect((await getSession(org.ctx(), s.id)).items.find((i) => i.id === itemA.id)).toMatchObject({ countRound: 2, countedQuantity: "9.000" });
    expect(await db.inventoryCount.count({ where: { itemId: itemA.id } })).toBe(3);

    // Buchen: B nicht gezählt → ausdrücklich 0
    const posted = await postSession(org.ctx("MARKTLEITUNG"), s.id, { zeroUncounted: true });
    expect(posted.status).toBe("POSTED");
    expect(await totals(a.id)).toMatchObject({ book: "9.000" });
    expect(await totals(b.id)).toMatchObject({ book: "0.000" });
    expect(await totals(found.id)).toMatchObject({ book: "3.000" });
    expect((await getProductStock(org.ctx(), a.id)).lastCount).toMatchObject({ countedQuantity: "9.000", bookQuantity: "10.000" });
    // Sperre aufgehoben, Wiederholung bucht nicht doppelt, Zählungen danach nicht möglich
    await createManualPosting(org.ctx(), { idempotencyKey: key(), type: "SALE", productId: a.id, locationId: loc.A, quantity: "1" });
    expect((await postSession(org.ctx("MARKTLEITUNG"), s.id, {})).replayed).toBe(true);
    expect(await db.stockPosting.count({ where: { type: "INVENTORY_ADJUSTMENT" } })).toBe(1);
    await expect(recordCount(org.ctx("LAGER"), s.id, { productId: a.id, locationId: loc.A, quantity: "1" })).rejects.toBeInstanceOf(ConflictError);
    await expect(db.inventoryItem.update({ where: { id: itemA.id }, data: { countedQuantity: "1" } })).rejects.toThrow(/abgeschlossen/);
  });

  it("Stichtagsbestand wird nicht nachträglich verändert; Teilinventur nach Warengruppe sperrt nur deren Artikel", async () => {
    const cement = await stocked("20", loc.A, { categoryId: org.categories["5010"] });
    const drill = await stocked("4", loc.A, { categoryId: org.categories["1010"] });
    const s = await createSession(org.ctx(), { title: "Zement", kind: "PARTIAL", warehouseId: loc.warehouseId, categoryId: org.categories["50"] });
    expect(s.items.map((i) => i.productId)).toEqual([cement.id]);
    await createManualPosting(org.ctx(), { idempotencyKey: key(), type: "SALE", productId: drill.id, locationId: loc.A, quantity: "1" });
    await expect(createManualPosting(org.ctx(), { idempotencyKey: key(), type: "SALE", productId: cement.id, locationId: loc.A, quantity: "1" })).rejects.toBeInstanceOf(StockLockedError);
    await expect(recordCount(org.ctx(), s.id, { productId: drill.id, locationId: loc.A, quantity: "1" })).rejects.toThrow(/Warengruppe/);
    await expect(db.inventoryItem.update({ where: { id: s.items[0].id }, data: { bookQuantity: "1" } })).rejects.toThrow(/unveränderlich/);
    const cancelled = await cancelSession(org.ctx(), s.id);
    expect(cancelled.status).toBe("CANCELLED");
    await createManualPosting(org.ctx(), { idempotencyKey: key(), type: "SALE", productId: cement.id, locationId: loc.A, quantity: "1" });
    expect((await totals(cement.id)).book).toBe("19.000");
  });

  it("verlangt bei hohem Differenzwert eine zweite Person (Vier-Augen-Prinzip)", async () => {
    await settings({ auditApprovalThreshold: "100" });
    const p = await stocked("50"); // Einstand 4,25 € (Testdaten)
    const creator = org.ctx("MARKTLEITUNG");
    const s = await createSession(creator, { title: "Stichprobe", kind: "PARTIAL", warehouseId: loc.warehouseId, locationIds: [loc.A] });
    await recordCount(org.ctx("LAGER"), s.id, { productId: p.id, locationId: loc.A, quantity: "10" }); // −40 × 4,25 = 170 €
    const review = await getSession(creator, s.id);
    expect(review.totals).toMatchObject({ differenceValue: "170.00", needsSecondPerson: true });
    await expect(postSession(creator, s.id, {})).rejects.toBeInstanceOf(ForbiddenError);
    const posted = await postSession(org.ctx("ADMIN"), s.id, {});
    expect(posted).toMatchObject({ status: "POSTED", differenceValue: "170.00", postedByName: "Test ADMIN" });
    expect((await totals(p.id)).book).toBe("10.000");
  });

  it("prüft Rechte: Zählen ohne Auswerten", async () => {
    await stocked("1");
    await expect(createSession(org.ctx("LAGER"), { title: "x", kind: "FULL", warehouseId: loc.warehouseId })).rejects.toBeInstanceOf(ForbiddenError);
    const s = await createSession(org.ctx(), { title: "x", kind: "FULL", warehouseId: loc.warehouseId });
    await expect(getSession(org.ctx("VERKAUF"), s.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(postSession(org.ctx("LAGER"), s.id, { zeroUncounted: true })).rejects.toBeInstanceOf(ForbiddenError);
  });
});
