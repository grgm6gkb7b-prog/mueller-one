import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { createProduct } from "@/modules/products/service";
import { createManualPosting, reversePosting } from "@/modules/inventory/service";
import { ensurePricingSetup, loadPriceLists } from "@/modules/pricing/data";
import { cancelReceipt, createReceipt, postReceipt, scanReceiptItem } from "@/modules/receiving/service";
import { createCustomer } from "@/modules/sales/customers";
import { addSalesItem, confirmSalesOrder, createSalesOrder, handoverSalesOrder } from "@/modules/sales/orders";
import {
  addCustomerReturnItem,
  cancelCustomerReturn,
  createCustomerReturn,
  customerReturnsForOrder,
  getCustomerReturn,
  listCustomerReturns,
  postCustomerReturn,
  removeCustomerReturnItem,
  updateCustomerReturnItem,
} from "@/modules/returns/customer";
import {
  addSupplierReturnItem,
  cancelSupplierReturn,
  createSupplierReturn,
  creditSupplierReturn,
  listSupplierReturns,
  shipSupplierReturn,
  updateSupplierReturn,
  updateSupplierReturnItem,
} from "@/modules/returns/supplier";
import { returnPdf } from "@/modules/returns/pdf";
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

async function product(gross: string | null, overrides: Record<string, unknown> = {}) {
  const p = await createProduct(org.ctx(), productInput(org, overrides));
  if (gross) {
    const { central } = await loadPriceLists(org.id);
    await db.price.create({ data: { organizationId: org.id, priceListId: central.id, productId: p.id, type: "REGULAR", status: "APPROVED", grossPrice: gross, netPrice: (Number(gross) / 1.19).toFixed(4), taxRatePercent: "19", validFrom: new Date("2026-01-01T00:00:00Z"), effectiveFrom: new Date("2026-01-01T00:00:00Z"), createdById: "seed", createdByName: "Test" } });
  }
  return p;
}
const stock = (productId: string, quantity: string, locationId = loc.A) => createManualPosting(org.ctx(), { type: "OPENING_BALANCE", idempotencyKey: key("ob"), productId, locationId, quantity });
const balance = async (productId: string, locationId: string, bucket: "UNRESTRICTED" | "BLOCKED" | "DAMAGED") =>
  (await db.stockBalance.findUnique({ where: { productId_locationId_bucket: { productId, locationId, bucket } } }))?.quantity.toFixed(3) ?? "0.000";
const verkauf = () => org.ctx("VERKAUF");
const lager = () => org.ctx("LAGER");

/** Auftrag über 10 Stück mit 10 % Rabatt, davon `delivered` ausgegeben */
async function deliveredOrder(productId: string, delivered: string) {
  const c = await createCustomer(verkauf(), { name: "Bauunternehmen Gartenweg GmbH", type: "BUSINESS" });
  const o = await createSalesOrder(verkauf(), { customerId: c.id }, { now: T0 });
  await addSalesItem(verkauf(), o.id, { productId, quantity: "10", discountPercent: "10" }, { now: T0 });
  const v = await confirmSalesOrder(verkauf(), o.id, {}, { now: T0 });
  await handoverSalesOrder(lager(), o.id, { idempotencyKey: key("out"), lines: [{ itemId: v.items[0].id, quantity: delivered }] }, { now: T0 });
  return { customer: c, order: v };
}

describe("Kundenretouren", () => {
  it("nimmt Ware aus einem Auftrag zurück, bucht je Zustand ein und begrenzt auf die ausgegebene Menge", async () => {
    const cement = await product("10.00", { name: "Zement 25 kg" });
    await stock(cement.id, "20", loc.A);
    const { order, customer } = await deliveredOrder(cement.id, "8");

    await expect(createCustomerReturn(org.ctx("EINKAUF"), { customerOrderId: order.id })).rejects.toBeInstanceOf(ForbiddenError);
    const r = await createCustomerReturn(verkauf(), { customerOrderId: order.id }, { now: T0 });
    expect(r).toMatchObject({ status: "DRAFT", number: expect.stringMatching(/^KR-\d{4}-00001$/), customer: { id: customer.id }, order: { number: order.number } });
    expect(r.orderLines).toEqual([expect.objectContaining({ delivered: "8.000", returned: "0.000", returnable: "8.000", unitPrice: "9.0000" })]);

    // Erstattung aus dem Auftrag (Preis nach Rabatt), Lagerplatz = Standardlagerplatz des Artikels
    let v = await addCustomerReturnItem(verkauf(), r.id, { customerOrderItemId: r.orderLines[0].itemId, quantity: "3", reason: "NOT_NEEDED", condition: "RESALEABLE" });
    expect(v.items[0]).toMatchObject({ quantity: "3.000", unitPrice: "9.0000", value: "27.00", locationCode: "Außen-10", orderLineNo: 1 });
    v = await addCustomerReturnItem(verkauf(), r.id, { productId: cement.id, quantity: "1", reason: "DAMAGED", condition: "DAMAGED", locationId: loc.A, note: "Sack aufgerissen" });
    expect(v.items[1]).toMatchObject({ customerOrderItemId: r.orderLines[0].itemId, locationCode: "A-01" });
    expect(v.total).toBe("36.00");
    expect(v.orderLines[0]).toMatchObject({ returned: "4.000", returnable: "4.000" });
    await expect(addCustomerReturnItem(verkauf(), r.id, { productId: cement.id, quantity: "5", reason: "DEFECT", condition: "INSPECT" })).rejects.toThrow(/Höchstens 4/);
    await expect(updateCustomerReturnItem(verkauf(), r.id, v.items[0].id, { quantity: "8", unitPrice: "9", reason: "NOT_NEEDED", condition: "RESALEABLE", locationId: loc.OUT, note: null })).rejects.toThrow(/Höchstens 7/);
    // Lagerplatz eines anderen Marktes ist nicht zulässig
    const otherStore = await db.store.create({ data: { organizationId: org.id, code: "M02", name: "Zweitmarkt" } });
    const otherLoc = (await db.warehouseLocation.create({ data: { warehouse: { create: { storeId: otherStore.id, code: "VK", name: "VK" } }, code: "X-01" } })).id;
    await expect(updateCustomerReturnItem(verkauf(), r.id, v.items[0].id, { quantity: "3", unitPrice: "9", reason: "NOT_NEEDED", condition: "RESALEABLE", locationId: otherLoc, note: null })).rejects.toBeInstanceOf(ValidationError);

    // Ein zweiter Entwurf zählt die offenen Mengen mit
    const r2 = await createCustomerReturn(verkauf(), { customerOrderId: order.id }, { now: T0 });
    expect(r2.orderLines[0].returnable).toBe("4.000");

    const posted = await postCustomerReturn(lager(), r.id, { now: T0 });
    expect(posted).toMatchObject({ status: "POSTED", replayed: false, postedByName: "Test LAGER" });
    expect(await balance(cement.id, loc.OUT, "UNRESTRICTED")).toBe("3.000");
    expect(await balance(cement.id, loc.A, "DAMAGED")).toBe("1.000");
    const posting = await db.stockPosting.findUniqueOrThrow({ where: { id: posted.postingId! } });
    expect(posting).toMatchObject({ type: "CUSTOMER_RETURN", sourceType: "CustomerReturn", sourceId: r.id });
    // Wiederholung bucht nicht doppelt
    expect(await postCustomerReturn(lager(), r.id)).toMatchObject({ replayed: true, postingId: posted.postingId });
    expect(await db.stockPosting.count({ where: { sourceId: r.id } })).toBe(1);

    // Gebucht ist unveränderlich; Belegbuchung nicht über das Bestandsbuch stornierbar
    await expect(addCustomerReturnItem(verkauf(), r.id, { productId: cement.id, quantity: "1", reason: "OTHER", condition: "RESALEABLE" })).rejects.toBeInstanceOf(ConflictError);
    await expect(cancelCustomerReturn(verkauf(), r.id, { reason: "Irrtum" })).rejects.toThrow(/Lieferantenretoure oder Abschrift/);
    await expect(reversePosting(org.ctx(), posted.postingId!, { reason: "Test" })).rejects.toThrow(/Kundenretoure/);
    await expect(db.customerReturn.update({ where: { id: r.id }, data: { status: "DRAFT" } })).rejects.toThrow();
    await expect(db.customerReturnItem.deleteMany({ where: { returnId: r.id } })).rejects.toThrow();

    // Nur noch 4 zurücknehmbar
    await expect(addCustomerReturnItem(verkauf(), r2.id, { productId: cement.id, quantity: "5", reason: "OTHER", condition: "RESALEABLE" })).rejects.toThrow(/Höchstens 4/);
    const d = await addCustomerReturnItem(verkauf(), r2.id, { productId: cement.id, quantity: "2", reason: "OTHER", condition: "RESALEABLE" });
    await removeCustomerReturnItem(verkauf(), r2.id, d.items[0].id);
    await expect(postCustomerReturn(verkauf(), r2.id)).rejects.toThrow(/mindestens eine Position/);
    const cancelled = await cancelCustomerReturn(verkauf(), r2.id, { reason: "Kunde behält die Ware" });
    expect(cancelled).toMatchObject({ status: "CANCELLED", cancelReason: "Kunde behält die Ware" });

    const list = await listCustomerReturns(org.ctx("MARKTLEITUNG"), { q: order.number });
    expect(list.items.map((i) => [i.number, i.status, i.total])).toEqual([[r2.number, "CANCELLED", "0.00"], [r.number, "POSTED", "36.00"]]);
    expect(list.counts).toMatchObject({ POSTED: 1, CANCELLED: 1 });
    expect((await customerReturnsForOrder(verkauf(), order.id)).map((x) => x.number)).toEqual([r.number, r2.number]);
    expect(await customerReturnsForOrder(org.ctx("STAMMDATEN"), order.id)).toEqual([]);

    const pdf = await returnPdf(verkauf(), "customer", r.id);
    expect(pdf.fileName).toBe(`Retourenbeleg-${r.number}.pdf`);
    expect(pdf.pdf.subarray(0, 4).toString()).toBe("%PDF");
  });

  it("Laufkundschaft ohne Auftrag: aktueller Preis, zu prüfende Ware gesperrt, Auftrag ohne Ausgabe abgelehnt", async () => {
    const drill = await product("89.00", { name: "Akkuschrauber", baseUnitId: org.units.STK, salesUnitId: org.units.STK, defaultLocation: null });
    const noPrice = await product(null, { name: "Schrauben lose" });
    const r = await createCustomerReturn(verkauf(), { customerName: "  Frau Beispiel ", note: "Kassenbon 4711" }, { now: T0 });
    expect(r).toMatchObject({ customer: null, customerLabel: "Frau Beispiel", order: null, store: { code: "M01" } });
    const v = await addCustomerReturnItem(verkauf(), r.id, { productId: drill.id, quantity: "1", reason: "DEFECT", condition: "INSPECT" }, { now: T0 });
    expect(v.items[0]).toMatchObject({ unitPrice: "89.0000", locationCode: "A-01" });
    await expect(addCustomerReturnItem(verkauf(), r.id, { productId: drill.id, quantity: "0,5", reason: "DEFECT", condition: "INSPECT" })).rejects.toThrow(/ganze/);
    await expect(addCustomerReturnItem(verkauf(), r.id, { productId: noPrice.id, quantity: "1", reason: "OTHER", condition: "RESALEABLE" }, { now: T0 })).rejects.toThrow(/Erstattungsbetrag/);
    await postCustomerReturn(verkauf(), r.id, { now: T0 });
    expect(await balance(drill.id, loc.A, "BLOCKED")).toBe("1.000");

    // Auftrag ohne Ausgabe
    const c = await createCustomer(verkauf(), { name: "Max Muster" });
    const o = await createSalesOrder(verkauf(), { customerId: c.id }, { now: T0 });
    await expect(createCustomerReturn(verkauf(), { customerOrderId: o.id })).rejects.toThrow(/noch keine Ware ausgegeben/);
    await expect(getCustomerReturn(verkauf(), "kein-uuid")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("Lieferantenretouren", () => {
  it("sendet Ware aus einem Wareneingang zurück, bucht aus, erfasst die Gutschrift und sperrt das Storno des Wareneingangs", async () => {
    const cement = await product("7.49", { name: "Zement 25 kg", defaultLocation: null });
    const gr = await createReceipt(lager(), { supplierId: org.suppliers.L1, deliveryNoteNumber: "LS-1", deliveryNoteDate: "2026-12-07", locationId: loc.A });
    const gtin = (await db.productBarcode.findFirstOrThrow({ where: { productId: cement.id, isPrimary: true } })).code;
    await scanReceiptItem(lager(), gr.id, { code: gtin, quantity: "10" });
    await scanReceiptItem(lager(), gr.id, { code: gtin, quantity: "2", damaged: true });
    await postReceipt(lager(), gr.id, { now: T0 });

    await expect(createSupplierReturn(verkauf(), { goodsReceiptId: gr.id })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createSupplierReturn(org.ctx("EINKAUF"), { goodsReceiptId: gr.id, supplierId: org.suppliers.L2 })).rejects.toThrow(/anderen Lieferanten/);
    const r = await createSupplierReturn(org.ctx("EINKAUF"), { goodsReceiptId: gr.id }, { now: T0 });
    expect(r).toMatchObject({ status: "DRAFT", number: expect.stringMatching(/^LR-\d{4}-00001$/), supplier: { supplierNumber: "L1" }, receipt: { deliveryNoteNumber: "LS-1" } });
    expect(r.receiptLines[0]).toMatchObject({ received: "10.000", damaged: "2.000", returnable: "12.000" });

    // Beschädigt gelieferte Ware: Bestandsart nach Grund, Preis = Einkaufspreis des Lieferanten
    let v = await addSupplierReturnItem(lager(), r.id, { goodsReceiptItemId: r.receiptLines[0].itemId, quantity: "2", reason: "DAMAGED" });
    expect(v.items[0]).toMatchObject({ bucket: "DAMAGED", unitPrice: "4.2500", value: "8.50", available: "2.000", supplierArticleNumber: "Z-25", locationId: r.receiptLines[0].locationId });
    await expect(addSupplierReturnItem(lager(), r.id, { productId: cement.id, quantity: "11", reason: "OVERSTOCK" })).rejects.toThrow(/Höchstens 10/);
    v = await addSupplierReturnItem(lager(), r.id, { productId: cement.id, quantity: "4", reason: "OVERSTOCK", unitPrice: "4,10" });
    expect(v.items[1]).toMatchObject({ bucket: "UNRESTRICTED", unitPrice: "4.1000" });
    expect(v.expectedCredit).toBe("24.90");

    // Offene Rücksendung verhindert das Storno des Wareneingangs
    await expect(cancelReceipt(org.ctx(), gr.id, { reason: "Falsch gebucht" })).rejects.toThrow(/Lieferantenretouren/);

    const shipped = await shipSupplierReturn(lager(), r.id, { now: T0 });
    expect(shipped).toMatchObject({ status: "SHIPPED", replayed: false, shippedByName: "Test LAGER" });
    const at = r.receiptLines[0].locationId;
    expect(await balance(cement.id, at, "DAMAGED")).toBe("0.000");
    expect(await balance(cement.id, at, "UNRESTRICTED")).toBe("6.000");
    expect(await shipSupplierReturn(lager(), r.id)).toMatchObject({ replayed: true });
    expect(await db.stockPosting.count({ where: { sourceType: "SupplierReturn", sourceId: r.id } })).toBe(1);
    await expect(reversePosting(org.ctx(), shipped.postingId!, { reason: "Test" })).rejects.toThrow(/Lieferantenretoure/);
    await expect(cancelSupplierReturn(lager(), r.id, { reason: "x" })).rejects.toThrow(/Wareneingang erfassen/);
    await expect(cancelReceipt(org.ctx(), gr.id, { reason: "Falsch gebucht" })).rejects.toThrow(/Lieferantenretouren/);

    // RMA-Nummer kommt nach dem Versand
    const withRma = await updateSupplierReturn(lager(), r.id, { rmaNumber: "RMA-778", note: null, version: shipped.version });
    expect(withRma.rmaNumber).toBe("RMA-778");
    await expect(creditSupplierReturn(lager(), r.id, { creditNoteNumber: "GS-1", creditedAmount: "abc" })).rejects.toBeInstanceOf(ValidationError);
    const credited = await creditSupplierReturn(org.ctx("EINKAUF"), r.id, { creditNoteNumber: "GS-1", creditedAmount: "24,00" }, { now: T0 });
    expect(credited).toMatchObject({ status: "CREDITED", creditedAmount: "24.00", creditDifference: "-0.90" });
    expect(await creditSupplierReturn(org.ctx("EINKAUF"), r.id, { creditNoteNumber: "GS-1", creditedAmount: "24.00" })).toMatchObject({ status: "CREDITED" });
    await expect(creditSupplierReturn(org.ctx("EINKAUF"), r.id, { creditNoteNumber: "GS-2", creditedAmount: "1" })).rejects.toBeInstanceOf(ConflictError);

    // Weitere Rücksendung: nur noch 6 aus dem Wareneingang möglich
    const r2 = await createSupplierReturn(lager(), { goodsReceiptId: gr.id }, { now: T0 });
    expect(r2.receiptLines[0]).toMatchObject({ returned: "6.000", returnable: "6.000" });
    await cancelSupplierReturn(lager(), r2.id, { reason: "doch nicht" });

    const list = await listSupplierReturns(org.ctx("EINKAUF"), {}, { now: new Date(T0.getTime() + 40 * 86_400_000) });
    expect(list.items.map((i) => [i.number, i.status])).toEqual([[r2.number, "CANCELLED"], [r.number, "CREDITED"]]);
    expect(list.openCredit).toBe("0.00");
    const pdf = await returnPdf(lager(), "supplier", r.id);
    expect(pdf.fileName).toBe(`Ruecksendeschein-${r.number}.pdf`);
  });

  it("ohne Wareneingang: Lagerplatz mit Bestand, nur vorhandener Bestand geht zurück, offene Gutschriften", async () => {
    const drill = await product("89.00", { name: "Akkuschrauber", baseUnitId: org.units.STK, salesUnitId: org.units.STK });
    await stock(drill.id, "1", loc.A);
    await stock(drill.id, "3", loc.B);
    const r = await createSupplierReturn(lager(), { supplierId: org.suppliers.L1, rmaNumber: "R-1" }, { now: T0 });
    await expect(addSupplierReturnItem(lager(), r.id, { productId: drill.id, quantity: "1", reason: "DEFECT" })).rejects.toThrow(/kein Bestand „beschädigt“/);
    const v = await addSupplierReturnItem(lager(), r.id, { productId: drill.id, quantity: "5", reason: "OVERSTOCK" });
    expect(v.items[0]).toMatchObject({ locationCode: "B-01", bucket: "UNRESTRICTED", available: "3.000" });
    await expect(shipSupplierReturn(lager(), r.id)).rejects.toThrow();
    expect((await db.supplierReturn.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("DRAFT");
    await updateSupplierReturnItem(lager(), r.id, v.items[0].id, { quantity: "3", unitPrice: "4.25", reason: "OVERSTOCK", locationId: loc.B, bucket: "UNRESTRICTED", note: null });
    await shipSupplierReturn(lager(), r.id, { now: T0 });
    expect(await balance(drill.id, loc.B, "UNRESTRICTED")).toBe("0.000");
    const list = await listSupplierReturns(lager(), { status: "SHIPPED" }, { now: new Date(T0.getTime() + 31 * 86_400_000) });
    expect(list.items[0]).toMatchObject({ creditOverdue: true, expectedCredit: "12.75" });
    expect(list.openCredit).toBe("12.75");
  });
});

