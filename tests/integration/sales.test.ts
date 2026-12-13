import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { ConflictError, ForbiddenError, InsufficientStockError, NotFoundError, ValidationError } from "@/server/errors";
import { createProduct } from "@/modules/products/service";
import { createManualPosting, getProductStock } from "@/modules/inventory/service";
import { closeReservation } from "@/modules/inventory/reservations";
import { ensurePricingSetup, loadPriceLists } from "@/modules/pricing/data";
import { getOrder, markOrdered, submitOrder } from "@/modules/purchasing/orders";
import { buildSuggestions } from "@/modules/purchasing/suggestions";
import { cancelReceipt, createReceipt, postReceipt, scanReceiptItem } from "@/modules/receiving/service";
import { addRelation } from "@/modules/products/relations";
import { createCustomer, getCustomer, listCustomers, updateCustomer } from "@/modules/sales/customers";
import {
  addSalesItem,
  cancelSalesOrder,
  confirmSalesOrder,
  createSalesOrder,
  getSalesOrder,
  handoverSalesOrder,
  listSalesOrders,
  procureSalesOrder,
  removeSalesItem,
  reopenSalesOrder,
  reserveSalesOrder,
  updateSalesItem,
  updateSalesOrder,
} from "@/modules/sales/orders";
import { salesOrderPdf } from "@/modules/sales/pdf";
import { createTestLocations, createTestOrg, key, productInput, resetDatabase, type TestLocations, type TestOrg } from "../support/fixtures";

let org: TestOrg;
let loc: TestLocations;
const T0 = new Date("2026-12-10T09:00:00.000Z");

beforeEach(async () => {
  await resetDatabase();
  org = await createTestOrg();
  loc = await createTestLocations(org);
  await ensurePricingSetup(org.id);
});

/** Artikel mit freigegebenem Regalpreis (zentrale Preisliste) */
async function product(gross: string | null, overrides: Record<string, unknown> = {}) {
  const p = await createProduct(org.ctx(), productInput(org, overrides));
  if (gross) {
    const { central } = await loadPriceLists(org.id);
    const net = (Number(gross) / 1.19).toFixed(4);
    await db.price.create({ data: { organizationId: org.id, priceListId: central.id, productId: p.id, type: "REGULAR", status: "APPROVED", grossPrice: gross, netPrice: net, taxRatePercent: "19", validFrom: new Date("2026-01-01T00:00:00Z"), effectiveFrom: new Date("2026-01-01T00:00:00Z"), createdById: "seed", createdByName: "Test" } });
  }
  return p;
}
const stock = (productId: string, quantity: string, locationId = loc.A) => createManualPosting(org.ctx(), { type: "OPENING_BALANCE", idempotencyKey: key("ob"), productId, locationId, quantity });
const customer = (overrides: Record<string, unknown> = {}) => createCustomer(org.ctx("VERKAUF"), { name: "Bauunternehmen Gartenweg GmbH", type: "BUSINESS", phone: "0170 1234567", street: "Gartenweg 4", postalCode: "12345", city: "Musterstadt", ...overrides });
const sell = org_ctx_verkauf;
function org_ctx_verkauf() {
  return org.ctx("VERKAUF");
}
const balance = async (productId: string, locationId: string, bucket: "UNRESTRICTED" | "RESERVED") =>
  (await db.stockBalance.findUnique({ where: { productId_locationId_bucket: { productId, locationId, bucket } } }))?.quantity.toFixed(3) ?? "0.000";

describe("Kundenstamm", () => {
  it("vergibt Kundennummern, ändert mit Versionsprüfung, sucht und protokolliert", async () => {
    const a = await customer();
    const b = await customer({ name: "Erika Mustermann", type: "PRIVATE", vatId: null, email: "erika@example.invalid" });
    expect(a).toMatchObject({ customerNumber: "KD-00001", type: "BUSINESS", country: "DE", isActive: true, version: 1 });
    expect(b.customerNumber).toBe("KD-00002");
    await expect(customer({ name: "  " })).rejects.toBeInstanceOf(ValidationError);
    await expect(customer({ vatId: "123" })).rejects.toThrow(ValidationError);
    await expect(createCustomer(org.ctx("LAGER"), { name: "X" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createCustomer(org.ctx("STAMMDATEN"), { name: "X" })).rejects.toBeInstanceOf(ForbiddenError);

    const u = await updateCustomer(sell(), a.id, { ...a, vatId: "de 123 456 789", version: 1 });
    expect(u).toMatchObject({ vatId: "DE123456789", version: 2 });
    await expect(updateCustomer(sell(), a.id, { ...a, name: "Veraltet", version: 1 })).rejects.toBeInstanceOf(ConflictError);
    expect((await getCustomer(sell(), a.id)).history[0]).toMatchObject({ action: "UPDATE", changes: { vatId: { old: null, new: "DE123456789" } } });
    expect((await listCustomers(sell(), { q: "gartenweg" })).map((c) => c.customerNumber)).toEqual(["KD-00001"]);
    expect((await listCustomers(sell(), { q: "KD-00002" })).map((c) => c.name)).toEqual(["Erika Mustermann"]);
    await expect(db.$executeRaw`DELETE FROM customers WHERE id = ${a.id}::uuid`).rejects.toThrow(/nicht erlaubt/);

    // Mandantentrennung
    const other = await createTestOrg("Anderer Markt");
    await expect(getCustomer(other.ctx(), a.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await listCustomers(other.ctx())).toEqual([]);
  });

  it("deaktiviert keinen Kunden mit offenem Auftrag", async () => {
    const c = await customer();
    const o = await createSalesOrder(sell(), { customerId: c.id, kind: "QUOTE" }, { now: T0 });
    await expect(updateCustomer(sell(), c.id, { ...c, isActive: false, version: c.version })).rejects.toThrow(/offene/);
    await cancelSalesOrder(sell(), o.id, { reason: "Kunde hat abgesagt" });
    expect((await updateCustomer(sell(), c.id, { ...c, isActive: false, version: c.version })).isActive).toBe(false);
    await expect(createSalesOrder(sell(), { customerId: c.id })).rejects.toThrow(ValidationError);
  });
});

describe("Angebot und Auftrag", () => {
  it("übernimmt Regalpreis und Steuersatz, rechnet Rabatt und Summen und schützt bestätigte Positionen", async () => {
    const c = await customer();
    const cement = await product("5.99", { name: "Zement 25 kg" });
    const noPrice = await product(null, { name: "Ohne Preis" });
    const q = await createSalesOrder(sell(), { customerId: c.id, kind: "QUOTE", customerReference: "Baustelle Gartenweg" }, { now: T0 });
    expect(q).toMatchObject({ status: "QUOTE", number: "KA-2026-00001", quoteValidUntil: "2026-12-24", store: { id: loc.storeId } });

    let v = await addSalesItem(sell(), q.id, { productId: cement.id, quantity: "10", discountPercent: "5" }, { now: T0 });
    expect(v.items[0]).toMatchObject({ unitPrice: "5.9900", listPrice: "5.9900", discountPercent: "5.00", taxRatePercent: "19.00", gross: "56.91" });
    expect(v.items[0].hints.map((h) => h.code)).toEqual(["BELOW_LIST_PRICE", "NO_STOCK"]);
    expect(v.totals).toMatchObject({ gross: "56.91", net: "47.82", tax: "9.09", discount: "2.99" });
    await expect(addSalesItem(sell(), q.id, { productId: cement.id, quantity: "1" })).rejects.toThrow(/bereits in Position 1/);
    await expect(addSalesItem(sell(), q.id, { productId: noPrice.id, quantity: "1" })).rejects.toThrow(/kein gültiger Verkaufspreis/);
    await expect(addSalesItem(sell(), q.id, { productId: cement.id, quantity: "1,5" })).rejects.toThrow(ValidationError);
    v = await addSalesItem(sell(), q.id, { productId: noPrice.id, quantity: "2", unitPrice: "12,50" }, { now: T0 });
    expect(v.items[1]).toMatchObject({ unitPrice: "12.5000", listPrice: null, gross: "25.00" });
    v = await updateSalesItem(sell(), q.id, v.items[1].id, { quantity: "3", unitPrice: "12.50", discountPercent: "" });
    expect(v.totals.gross).toBe("94.41");
    await expect(updateSalesItem(sell(), q.id, v.items[1].id, { quantity: "3", unitPrice: "12.50", discountPercent: "120" })).rejects.toThrow(ValidationError);
    v = await removeSalesItem(sell(), q.id, v.items[1].id);
    expect(v.items).toHaveLength(1);

    // Lager und Einkauf sehen Aufträge, dürfen sie aber nicht bearbeiten
    await expect(addSalesItem(org.ctx("LAGER"), q.id, { productId: noPrice.id, quantity: "1", unitPrice: "1" })).rejects.toBeInstanceOf(ForbiddenError);
    expect((await getSalesOrder(org.ctx("EINKAUF"), q.id)).number).toBe(q.number);
    await expect(getSalesOrder(org.ctx("STAMMDATEN"), q.id)).rejects.toBeInstanceOf(ForbiddenError);

    const pdf = await salesOrderPdf(sell(), q.id, null);
    expect(pdf.fileName).toBe("Angebot-KA-2026-00001.pdf");
    expect(pdf.pdf.subarray(0, 4).toString()).toBe("%PDF");
    await expect(salesOrderPdf(sell(), q.id, "confirmation")).rejects.toThrow(/erst nach der Bestätigung/);

    // Angebot annehmen: Positionen werden unveränderlich (Dienst und Trigger)
    await confirmSalesOrder(sell(), q.id, {}, { now: T0 });
    await expect(updateSalesItem(sell(), q.id, v.items[0].id, { quantity: "5", unitPrice: "1", discountPercent: "0" })).rejects.toThrow(/zur Bearbeitung öffnen/);
    await expect(db.$executeRaw`UPDATE customer_order_items SET unit_price = 0.01 WHERE order_id = ${q.id}::uuid`).rejects.toThrow(/unveränderlich/);
    await expect(db.$executeRaw`UPDATE customer_orders SET status = 'QUOTE' WHERE id = ${q.id}::uuid`).rejects.toThrow(/Unzulässiger Statuswechsel/);
    await expect(db.$executeRaw`DELETE FROM customer_orders WHERE id = ${q.id}::uuid`).rejects.toThrow(/nicht gelöscht/);
    await expect(db.$executeRaw`UPDATE customer_order_items SET delivered_quantity = 11 WHERE order_id = ${q.id}::uuid`).rejects.toThrow(/delivered_range/);
  });

  it("prüft Kopfdaten mit Versionsnummer und lehnt leere Aufträge ab", async () => {
    const c = await customer();
    const o = await createSalesOrder(sell(), { customerId: c.id, fulfillment: "DELIVERY", requestedDate: "2026-12-12" }, { now: T0 });
    expect(o).toMatchObject({ status: "DRAFT", fulfillment: "DELIVERY", quoteValidUntil: null });
    await expect(confirmSalesOrder(sell(), o.id)).rejects.toThrow(/keine Positionen/);
    const u = await updateSalesOrder(sell(), o.id, { customerId: c.id, fulfillment: "DELIVERY", requestedDate: "2026-12-14", deliveryAddress: "Baustelle\nGartenweg 4\n12345 Musterstadt", version: o.version });
    expect(u).toMatchObject({ requestedDate: "2026-12-14", deliveryAddress: "Baustelle\nGartenweg 4\n12345 Musterstadt" });
    await expect(updateSalesOrder(sell(), o.id, { customerId: c.id, version: o.version })).rejects.toBeInstanceOf(ConflictError);
    expect((await getSalesOrder(sell(), o.id, { now: new Date("2026-12-20T10:00:00Z") })).overdue).toBe(true);
  });
  it("nimmt ausgelistete Artikel nicht auf und schlägt den Ersatzartikel vor", async () => {
    const c = await customer();
    const old = await product("9.99", { name: "Altes Modell" });
    const successor = await product("11.99", { name: "Neues Modell" });
    await db.product.update({ where: { id: old.id }, data: { status: "DELISTED" } });
    await addRelation(org.ctx(), old.id, { relatedProductId: successor.id, type: "REPLACEMENT" });
    const o = await createSalesOrder(sell(), { customerId: c.id }, { now: T0 });
    await expect(addSalesItem(sell(), o.id, { productId: old.id, quantity: "1" })).rejects.toThrow(new RegExp(`ausgelistet.*Vorschlag: ${successor.fields.articleNumber} Neues Modell`));
  });
});

describe("Reservierung und Ausgabe", () => {
  it("reserviert beim Bestätigen aus freiem Bestand, gibt in Teilen aus und schließt ab", async () => {
    const c = await customer();
    const cement = await product("5.99", { name: "Zement 25 kg" });
    await stock(cement.id, "6", loc.A);
    await stock(cement.id, "10", loc.OUT);
    const o = await createSalesOrder(sell(), { customerId: c.id }, { now: T0 });
    await addSalesItem(sell(), o.id, { productId: cement.id, quantity: "12" }, { now: T0 });
    let v = await confirmSalesOrder(sell(), o.id, {}, { now: T0 });
    expect(v).toMatchObject({ status: "READY", allReserved: true, confirmedByName: "Test VERKAUF" });
    expect(v.items[0]).toMatchObject({ reserved: "12.000", shortfall: "0.000", free: "4.000" });
    // größter freier Bestand zuerst: 10 im Außenlager, dann 2 an A-01
    expect(v.items[0].reservations.map((r) => [r.locationCode, r.quantity]).sort()).toEqual([["A-01", "2.000"], ["Außen-10", "10.000"]]);
    expect(await balance(cement.id, loc.A, "UNRESTRICTED")).toBe("4.000");
    expect(await balance(cement.id, loc.OUT, "RESERVED")).toBe("10.000");

    // Reservierungen aus Aufträgen werden nicht über die allgemeine Reservierungsliste ausgegeben
    await expect(closeReservation(org.ctx(), v.items[0].reservations[0].id, { action: "CONSUME", reason: null })).rejects.toThrow(/Kundenauftrag/);
    await expect(closeReservation(org.ctx(), v.items[0].reservations[0].id, { action: "RELEASE", reason: null })).rejects.toThrow(/stornieren/);

    // Teilausgabe: 7 Sack (aus der älteren bzw. größeren Reservierung), Rest bleibt reserviert
    const k1 = key("out");
    await expect(handoverSalesOrder(org.ctx("EINKAUF"), o.id, { idempotencyKey: k1, lines: [{ itemId: v.items[0].id, quantity: "7" }] })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(handoverSalesOrder(org.ctx("LAGER"), o.id, { idempotencyKey: k1, lines: [{ itemId: v.items[0].id, quantity: "13" }] })).rejects.toThrow(/Höchstens 12/);
    const h = await handoverSalesOrder(org.ctx("LAGER"), o.id, { idempotencyKey: k1, lines: [{ itemId: v.items[0].id, quantity: "7" }] }, { now: T0 });
    expect(h).toMatchObject({ status: "PARTIALLY_DELIVERED", replayed: false });
    expect(h.items[0]).toMatchObject({ delivered: "7.000", open: "5.000", reserved: "5.000" });
    // Doppelklick: gleiche Ausgabe wird nicht doppelt gebucht
    const again = await handoverSalesOrder(org.ctx("LAGER"), o.id, { idempotencyKey: k1, lines: [{ itemId: v.items[0].id, quantity: "7" }] });
    expect(again).toMatchObject({ replayed: true, postingId: h.postingId });
    expect(again.items[0].delivered).toBe("7.000");
    const book = await getProductStock(org.ctx(), cement.id);
    expect(book.totals).toMatchObject({ book: "9.000", RESERVED: "5.000", UNRESTRICTED: "4.000" });

    v = await handoverSalesOrder(org.ctx("LAGER"), o.id, { idempotencyKey: key("out"), lines: [{ itemId: v.items[0].id, quantity: "5" }] }, { now: T0 });
    expect(v).toMatchObject({ status: "COMPLETED", allReserved: false });
    expect(v.handovers).toHaveLength(2);
    expect(v.handovers.map((x) => x.lines.reduce((sum, l) => sum + Number(l.quantity), 0)).sort()).toEqual([5, 7]);
    expect(await db.stockReservation.count({ where: { customerOrderId: o.id, status: "ACTIVE" } })).toBe(0);
    expect((await getProductStock(org.ctx(), cement.id)).totals).toMatchObject({ book: "4.000", RESERVED: "0.000" });
    expect(v.history.map((x) => x.action)).toEqual(expect.arrayContaining(["CREATE", "ITEM_ADD", "CONFIRM", "HANDOVER"]));
    await expect(cancelSalesOrder(sell(), o.id, { reason: "zu spät" })).rejects.toThrow(/bereits abgeschlossen/);
  });

  it("reserviert nach, gibt ohne Reservierung aus freiem Bestand aus und storniert den Rest", async () => {
    const c = await customer();
    const drill = await product("129.00", { name: "Bohrschrauber", baseUnitId: org.units.STK, salesUnitId: org.units.STK, purchaseUnitId: org.units.STK, purchaseUnitFactor: "1" });
    const o = await createSalesOrder(sell(), { customerId: c.id }, { now: T0 });
    await addSalesItem(sell(), o.id, { productId: drill.id, quantity: "3" });
    let v = await confirmSalesOrder(sell(), o.id, {}, { now: T0 });
    expect(v).toMatchObject({ status: "CONFIRMED", toProcureLines: 1 });
    expect(v.items[0]).toMatchObject({ reserved: "0.000", shortfall: "3.000", toProcure: "3.000" });
    expect((await listSalesOrders(sell(), { status: "TO_PROCURE" })).items.map((x) => x.id)).toEqual([o.id]);

    await stock(drill.id, "2", loc.B);
    v = await reserveSalesOrder(sell(), o.id, { now: T0 });
    expect(v).toMatchObject({ status: "CONFIRMED", reservedLines: 1 });
    expect(v.items[0]).toMatchObject({ reserved: "2.000", shortfall: "1.000" });

    // Ausgabe von 3 Stück, nur 2 reserviert, 0 frei → abgewiesen, nichts gebucht
    await expect(handoverSalesOrder(sell(), o.id, { idempotencyKey: key("out"), lines: [{ itemId: v.items[0].id, quantity: "3" }] })).rejects.toBeInstanceOf(InsufficientStockError);
    await stock(drill.id, "1", loc.C);
    v = await handoverSalesOrder(sell(), o.id, { idempotencyKey: key("out"), lines: [{ itemId: v.items[0].id, quantity: "3" }] }, { now: T0 });
    expect(v.status).toBe("COMPLETED");

    // zweiter Auftrag: Teilausgabe, dann Rest stornieren → abgeschlossen, Reservierung frei
    await stock(drill.id, "4", loc.B);
    const o2 = await createSalesOrder(sell(), { customerId: c.id }, { now: T0 });
    await addSalesItem(sell(), o2.id, { productId: drill.id, quantity: "4" });
    v = await confirmSalesOrder(sell(), o2.id, {}, { now: T0 });
    v = await handoverSalesOrder(sell(), o2.id, { idempotencyKey: key("out"), lines: [{ itemId: v.items[0].id, quantity: "1" }] });
    await expect(reopenSalesOrder(sell(), o2.id)).rejects.toThrow(/ohne Ausgabe/);
    v = await cancelSalesOrder(sell(), o2.id, { reason: "Rest nicht mehr benötigt" });
    expect(v).toMatchObject({ status: "CLOSED", closeReason: "Rest nicht mehr benötigt" });
    expect(await balance(drill.id, loc.B, "UNRESTRICTED")).toBe("3.000");
    expect(await balance(drill.id, loc.B, "RESERVED")).toBe("0.000");
  });

  it("öffnet bestätigte Aufträge zur Bearbeitung und storniert mit Auflösung der Reservierung", async () => {
    const c = await customer();
    const cement = await product("5.99");
    await stock(cement.id, "20");
    const o = await createSalesOrder(sell(), { customerId: c.id }, { now: T0 });
    await addSalesItem(sell(), o.id, { productId: cement.id, quantity: "5" });
    await confirmSalesOrder(sell(), o.id, {}, { now: T0 });
    expect(await balance(cement.id, loc.A, "RESERVED")).toBe("5.000");
    let v = await reopenSalesOrder(sell(), o.id);
    expect(v).toMatchObject({ status: "DRAFT", confirmedAt: null });
    expect(await balance(cement.id, loc.A, "RESERVED")).toBe("0.000");
    v = await updateSalesItem(sell(), o.id, v.items[0].id, { quantity: "8", unitPrice: "5.99", discountPercent: "0" });
    await expect(removeSalesItem(sell(), o.id, v.items[0].id)).rejects.toThrow(/Reservierungen/);
    v = await confirmSalesOrder(sell(), o.id, { version: v.version }, { now: T0 });
    expect(v.items[0].reserved).toBe("8.000");
    v = await cancelSalesOrder(sell(), o.id, { reason: "Kunde storniert" });
    expect(v.status).toBe("CANCELLED");
    expect(await balance(cement.id, loc.A, "UNRESTRICTED")).toBe("20.000");
    await expect(handoverSalesOrder(sell(), o.id, { idempotencyKey: key("out"), lines: [{ itemId: v.items[0].id, quantity: "1" }] })).rejects.toThrow(/nur aus bestätigten/);
  });

  it("verteilt knappe Ware ohne Überreservierung bei gleichzeitiger Bestätigung", async () => {
    const c = await customer();
    const cement = await product("5.99");
    await stock(cement.id, "10");
    const orders = [];
    for (let i = 0; i < 4; i++) {
      const o = await createSalesOrder(sell(), { customerId: c.id }, { now: T0 });
      await addSalesItem(sell(), o.id, { productId: cement.id, quantity: "4" });
      orders.push(o.id);
    }
    const results = await Promise.allSettled(orders.map((id) => confirmSalesOrder(sell(), id, {}, { now: T0 })));
    const reserved = await db.stockReservation.aggregate({ where: { productId: cement.id, status: "ACTIVE" }, _sum: { quantity: true } });
    expect(reserved._sum.quantity?.toFixed(3)).toBe("10.000");
    expect(await balance(cement.id, loc.A, "UNRESTRICTED")).toBe("0.000");
    // Aufträge, deren Reservierung parallel scheiterte, bleiben unbestätigt und können erneut bestätigt werden
    for (const [i, r] of results.entries()) if (r.status === "rejected") expect((await getSalesOrder(sell(), orders[i])).status).toBe("DRAFT");
  });
});

describe("Kundenbestellung beim Lieferanten", () => {
  it("bestellt Fehlware, reserviert sie beim Wareneingang und löst sie beim Storno wieder auf", async () => {
    const c = await customer();
    const tile = await product("24.90", { name: "Terrassenplatte Granit", baseUnitId: org.units.STK, salesUnitId: org.units.STK, purchaseUnitId: org.units.STK, purchaseUnitFactor: "1", suppliers: [{ supplierId: org.suppliers.L2, supplierArticleNumber: "TP-60", isPreferred: true, listPurchasePrice: "14.00", minOrderQuantity: null, leadTimeDays: 7 }] });
    await stock(tile.id, "5", loc.A);
    const o = await createSalesOrder(sell(), { customerId: c.id, customerReference: "Terrasse" }, { now: T0 });
    await addSalesItem(sell(), o.id, { productId: tile.id, quantity: "30" });
    let v = await confirmSalesOrder(sell(), o.id, {}, { now: T0 });
    expect(v.items[0]).toMatchObject({ reserved: "5.000", shortfall: "25.000", toProcure: "25.000" });

    // Verkauf darf nicht beim Lieferanten bestellen; Einkauf schon
    await expect(procureSalesOrder(sell(), o.id)).rejects.toBeInstanceOf(ForbiddenError);
    const p = await procureSalesOrder(org.ctx("EINKAUF"), o.id, {}, { now: T0 });
    expect(p.created).toEqual([{ id: expect.any(String), number: "BE-2026-00001", supplierName: "Lieferant L2", lines: 1 }]);
    expect(p.items[0]).toMatchObject({ onOrder: "25.000", toProcure: "0.000" });
    expect(p.toProcureLines).toBe(0);
    await expect(procureSalesOrder(org.ctx("EINKAUF"), o.id)).rejects.toThrow(/bereits bestellt/);
    const po = await getOrder(org.ctx(), p.created[0].id);
    expect(po).toMatchObject({ source: "CUSTOMER_ORDER", status: "DRAFT", expectedDeliveryDate: "2026-12-17", customerOrder: { id: o.id, number: o.number } });
    expect(po.items[0]).toMatchObject({ orderUnit: "STK", quantity: "25.000", unitPrice: "14.0000", note: `für ${o.number}` });

    // Kundenbestellung zählt nicht als Zulauf für die Disposition
    const sugg = await buildSuggestions(org.ctx(), {}, { now: T0 });
    expect(sugg.groups.flatMap((g) => g.lines).find((l) => l.productId === tile.id)?.incoming ?? "0.000").toBe("0.000");

    await submitOrder(org.ctx("EINKAUF"), po.id, { now: T0 });
    await markOrdered(org.ctx("EINKAUF"), po.id, { now: T0 });
    // Wareneingang mit 28 Stück: 25 für den Kunden reservieren, 3 bleiben frei
    const r = await createReceipt(org.ctx("LAGER"), { supplierId: org.suppliers.L2, deliveryNoteNumber: "LS-1", locationId: loc.OUT, purchaseOrderId: po.id });
    await scanReceiptItem(org.ctx("LAGER"), r.id, { productId: tile.id, quantity: "28" });
    await postReceipt(org.ctx("LAGER"), r.id, { now: T0 });
    v = await getSalesOrder(sell(), o.id);
    expect(v).toMatchObject({ status: "READY", allReserved: true });
    expect(v.items[0]).toMatchObject({ reserved: "30.000", shortfall: "0.000", onOrder: "0.000" });
    expect(await balance(tile.id, loc.OUT, "RESERVED")).toBe("25.000");
    expect(await balance(tile.id, loc.OUT, "UNRESTRICTED")).toBe("3.000");
    expect(v.history.map((h) => h.action)).toContain("RESERVE_FROM_RECEIPT");
    expect((await listSalesOrders(sell(), { status: "READY" })).items.map((x) => x.id)).toEqual([o.id]);

    const pick = await salesOrderPdf(org.ctx("LAGER"), o.id, "pickup");
    expect(pick.fileName).toBe(`Abholschein-${o.number}.pdf`);

    // Storno des Wareneingangs: Reservierung aus dem Wareneingang wird aufgelöst, Auftrag wartet wieder
    await cancelReceipt(org.ctx(), r.id, { reason: "falsche Lieferung" }, { now: T0 });
    v = await getSalesOrder(sell(), o.id);
    expect(v).toMatchObject({ status: "CONFIRMED" });
    expect(v.items[0]).toMatchObject({ reserved: "5.000", shortfall: "25.000", onOrder: "25.000" });
    expect(await balance(tile.id, loc.OUT, "RESERVED")).toBe("0.000");
  });

  it("verlangt Lieferant und Einkaufspreis für die Kundenbestellung", async () => {
    const c = await customer();
    const p = await product("9.99", { suppliers: [] });
    const o = await createSalesOrder(sell(), { customerId: c.id }, { now: T0 });
    await addSalesItem(sell(), o.id, { productId: p.id, quantity: "2" });
    await confirmSalesOrder(sell(), o.id, {}, { now: T0 });
    await expect(procureSalesOrder(org.ctx(), o.id)).rejects.toThrow(/kein aktiver Lieferant/);
    await expect(procureSalesOrder(org.ctx(), (await createSalesOrder(sell(), { customerId: c.id })).id)).rejects.toThrow(/bestätigte/);
  });
});
