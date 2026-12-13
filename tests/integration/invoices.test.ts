import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { ConflictError, ForbiddenError, ValidationError } from "@/server/errors";
import { createProduct } from "@/modules/products/service";
import { createReceipt, postReceipt, scanReceiptItem } from "@/modules/receiving/service";
import { addOrderItem, createOrder, markOrdered, submitOrder } from "@/modules/purchasing/orders";
import { updatePurchasingSettings } from "@/modules/purchasing/settings";
import { addSupplierReturnItem, createSupplierReturn, shipSupplierReturn } from "@/modules/returns/supplier";
import {
  addInvoiceItem,
  cancelInvoice,
  createInvoice,
  decideInvoice,
  getInvoice,
  invoiceableOrders,
  invoicesForOrder,
  listInvoices,
  removeInvoiceItem,
  reopenInvoice,
  submitInvoice,
  updateInvoice,
  updateInvoiceItem,
} from "@/modules/purchasing/invoices";
import { createTestLocations, createTestOrg, productInput, resetDatabase, type TestLocations, type TestOrg } from "../support/fixtures";

let org: TestOrg;
let loc: TestLocations;
const T0 = new Date("2026-12-10T09:00:00.000Z");
const einkauf = () => org.ctx("EINKAUF");

beforeEach(async () => {
  await resetDatabase();
  org = await createTestOrg();
  loc = await createTestLocations(org);
});

/** Bestellung über 2 Paletten Zement (80 Sack à 4,25 €), davon 30 Sack geliefert (2 beschädigt) */
async function deliveredOrder(received = "28", damaged = "2") {
  const cement = await createProduct(org.ctx(), productInput(org, { name: "Zement 25 kg" }));
  const o = await createOrder(einkauf(), { supplierId: org.suppliers.L1, deliveryLocationId: loc.OUT }, { now: T0 });
  await addOrderItem(einkauf(), o.id, { productId: cement.id, orderQuantity: "2" });
  await submitOrder(einkauf(), o.id, { now: T0 });
  await markOrdered(einkauf(), o.id, { now: T0 });
  const gr = await createReceipt(org.ctx("LAGER"), { supplierId: org.suppliers.L1, deliveryNoteNumber: "LS-1", locationId: loc.A, purchaseOrderId: o.id });
  const gtin = (await db.productBarcode.findFirstOrThrow({ where: { productId: cement.id, isPrimary: true } })).code;
  await scanReceiptItem(org.ctx("LAGER"), gr.id, { code: gtin, quantity: received });
  if (damaged !== "0") await scanReceiptItem(org.ctx("LAGER"), gr.id, { code: gtin, quantity: damaged, damaged: true });
  await postReceipt(org.ctx("LAGER"), gr.id, { now: T0 });
  return { cement, orderId: o.id, receiptId: gr.id };
}

const header = (nr: string, extra: Record<string, unknown> = {}) => ({ supplierInvoiceNumber: nr, invoiceDate: "2026-12-11", dueDate: "2027-01-10", ...extra });

describe("Rechnungsprüfung", () => {
  it("belegt die Positionen aus der Lieferung vor und gibt eine Rechnung ohne Abweichung sofort frei", async () => {
    const { orderId } = await deliveredOrder();
    expect((await invoiceableOrders(einkauf())).map((o) => o.id)).toEqual([orderId]);
    await expect(createInvoice(org.ctx("LAGER"), { purchaseOrderId: orderId, ...header("R-1") })).rejects.toBeInstanceOf(ForbiddenError);

    const inv = await createInvoice(einkauf(), { purchaseOrderId: orderId, ...header("R-1") }, { now: T0 });
    expect(inv).toMatchObject({ status: "DRAFT", number: expect.stringMatching(/^RE-2026-00001$/), supplierInvoiceNumber: "R-1", order: { id: orderId } });
    expect(inv.lines).toHaveLength(1);
    expect(inv.lines[0]).toMatchObject({ quantity: "30.000", unitPrice: "4.2500", net: "127.50", taxRatePercent: "19.00", order: { orderedQuantity: "80.000", receivedQuantity: "30.000", openToInvoice: "30.000" }, deviations: [] });
    expect(inv.match).toMatchObject({ net: "127.50", tax: "24.23", gross: "151.73", totalDifference: null });

    // Ohne bzw. mit falschem Rechnungsbetrag kein Abschluss
    await expect(submitInvoice(einkauf(), inv.id)).rejects.toThrow(/Rechnungsbetrag brutto/);
    await updateInvoice(einkauf(), inv.id, { ...header("R-1"), printedGrossTotal: "161,73", version: inv.version });
    await expect(submitInvoice(einkauf(), inv.id)).rejects.toThrow(/weicht um 10,00\s€/);
    const v = await getInvoice(einkauf(), inv.id);
    await updateInvoice(einkauf(), inv.id, { ...header("R-1"), printedGrossTotal: "151,75", version: v.version });

    const done = await submitInvoice(einkauf(), inv.id, { now: T0 });
    expect(done).toMatchObject({ status: "APPROVED", decidedByName: "automatisch (ohne Abweichung)", submittedByName: "Test EINKAUF", match: { gross: "151.73", deviations: [], deviationAmount: "0.00" } });
    await expect(updateInvoice(einkauf(), inv.id, { ...header("R-1x"), version: done.version })).rejects.toBeInstanceOf(ConflictError);
    await expect(cancelInvoice(einkauf(), inv.id, { reason: "x" })).rejects.toThrow(/Gutschrift/);

    // Alles berechnet: die nächste Rechnung hat keine offene Menge; Rechnungsnummer nur einmal je Lieferant
    await expect(createInvoice(einkauf(), { purchaseOrderId: orderId, ...header("r-1") })).rejects.toMatchObject({ details: { code: "DUPLICATE_INVOICE" } });
    const second = await createInvoice(einkauf(), { purchaseOrderId: orderId, ...header("R-2") });
    expect(second.lines).toHaveLength(0);
    expect((await invoicesForOrder(einkauf(), orderId)).map((i) => i.status)).toEqual(["APPROVED", "DRAFT"]);

    // Datenbank schützt abgeschlossene Rechnungen
    await expect(db.supplierInvoiceItem.updateMany({ where: { invoiceId: inv.id }, data: { quantity: "1" } })).rejects.toThrow(/unveränderlich/);
    await expect(db.supplierInvoice.delete({ where: { id: inv.id } })).rejects.toThrow();
  });

  it("markiert Mehrmenge, Preisabweichung und Fracht und verlangt eine zweite Person", async () => {
    const { orderId } = await deliveredOrder();
    const inv = await createInvoice(einkauf(), { purchaseOrderId: orderId, ...header("R-7", { surchargeNet: "15" }) });
    let v = await updateInvoiceItem(einkauf(), inv.id, inv.lines[0].id, { quantity: "32", unitPrice: "4,40" });
    expect(v.lines[0].deviations.map((d) => d.code).sort()).toEqual(["PRICE_ABOVE_ORDER", "QUANTITY_OVER_DELIVERED"]);
    // 32 × 4,40 = 140,80 + Fracht 15 = 155,80 netto, 29,60 USt
    expect(v.match).toMatchObject({ net: "155.80", tax: "29.60", gross: "185.40" });
    v = await updateInvoice(einkauf(), inv.id, { ...header("R-7", { surchargeNet: "15" }), printedGrossTotal: "185.40", version: v.version });

    const pending = await submitInvoice(einkauf(), inv.id);
    expect(pending.status).toBe("PENDING_APPROVAL");
    expect(pending.match.deviations.map((d) => d.code)).toEqual(["QUANTITY_OVER_DELIVERED", "PRICE_ABOVE_ORDER", "SURCHARGE"]);
    // Mehrmenge 2 × 4,40 + Mehrpreis 32 × 0,15 + Fracht 15
    expect(pending.match.deviationAmount).toBe("28.60");
    expect((await listInvoices(einkauf())).counts).toMatchObject({ OPEN: 1, PENDING_APPROVAL: 1, APPROVED: 0 });

    await expect(decideInvoice(einkauf(), inv.id, { decision: "APPROVE", comment: "ok" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(decideInvoice(org.ctx("MARKTLEITUNG"), inv.id, { decision: "DISPUTE" })).rejects.toBeInstanceOf(ValidationError);
    const disputed = await decideInvoice(org.ctx("MARKTLEITUNG"), inv.id, { decision: "DISPUTE", comment: "Fracht nicht vereinbart, Preis laut Bestellung 4,25 €" });
    expect(disputed).toMatchObject({ status: "DISPUTED", decidedByName: "Test MARKTLEITUNG", decisionComment: expect.stringMatching(/Fracht/) });

    // Lieferant korrigiert: wieder bearbeiten, anpassen, erneut abschließen
    const reopened = await reopenInvoice(einkauf(), inv.id);
    expect(reopened.status).toBe("DRAFT");
    await updateInvoiceItem(einkauf(), inv.id, inv.lines[0].id, { quantity: "30", unitPrice: "4.25" });
    const fixed = await getInvoice(einkauf(), inv.id);
    await updateInvoice(einkauf(), inv.id, { ...header("R-7"), surchargeNet: "", printedGrossTotal: "151.73", version: fixed.version });
    expect((await submitInvoice(einkauf(), inv.id)).status).toBe("APPROVED");
    expect((await getInvoice(einkauf(), inv.id)).history.map((h) => h.action)).toEqual(["CREATE", "ITEM_UPDATE", "UPDATE", "SUBMIT", "DISPUTE", "REOPEN", "ITEM_UPDATE", "UPDATE", "SUBMIT"]);
  });

  it("Marktleitung darf eigene Abweichungen nicht selbst freigeben, eine zweite Person schon", async () => {
    const { orderId } = await deliveredOrder();
    const ml = org.ctx("MARKTLEITUNG");
    const inv = await createInvoice(ml, { purchaseOrderId: orderId, ...header("R-8") });
    await updateInvoiceItem(ml, inv.id, inv.lines[0].id, { quantity: "30", unitPrice: "5" });
    const v = await getInvoice(ml, inv.id);
    await updateInvoice(ml, inv.id, { ...header("R-8"), printedGrossTotal: "178.50", version: v.version });
    await submitInvoice(ml, inv.id);
    await expect(decideInvoice(ml, inv.id, { decision: "APPROVE", comment: "passt" })).rejects.toBeInstanceOf(ForbiddenError);
    const ok = await decideInvoice(org.ctx(), inv.id, { decision: "APPROVE", comment: "Preiserhöhung telefonisch bestätigt" });
    expect(ok).toMatchObject({ status: "APPROVED", decidedByName: "Test ADMIN" });
    await expect(decideInvoice(org.ctx(), inv.id, { decision: "APPROVE", comment: "nochmal" })).rejects.toBeInstanceOf(ConflictError);
  });

  it("toleriert kleine Preisabweichungen nach den Einkaufsregeln", async () => {
    const { orderId } = await deliveredOrder();
    const inv = await createInvoice(einkauf(), { purchaseOrderId: orderId, ...header("R-3") });
    // +0,05 € je Sack = 1,2 %, Mehrbetrag 1,50 € → innerhalb 2 % und 10 €
    let v = await updateInvoiceItem(einkauf(), inv.id, inv.lines[0].id, { quantity: "30", unitPrice: "4.30" });
    expect(v.lines[0]).toMatchObject({ deviations: [], hints: [expect.objectContaining({ code: "PRICE_WITHIN_TOLERANCE" })] });
    await updatePurchasingSettings(org.ctx(), { approvalThreshold: "2500", demandWindowDays: 90, invoicePriceTolerancePercent: "1" });
    v = await getInvoice(einkauf(), inv.id);
    expect(v.tolerance).toEqual({ percent: "1.00", amount: "10.00" });
    expect(v.lines[0].deviations.map((d) => d.code)).toEqual(["PRICE_ABOVE_ORDER"]);
    // Günstiger als bestellt ist keine Abweichung
    v = await updateInvoiceItem(einkauf(), inv.id, inv.lines[0].id, { quantity: "20", unitPrice: "4.00" });
    expect(v.lines[0].deviations).toEqual([]);
    expect(v.lines[0].hints.map((h) => h.code).sort()).toEqual(["PRICE_BELOW_ORDER", "QUANTITY_PARTIAL"]);
  });

  it("rechnet Teilrechnungen und Rücksendungen gegen die gelieferte Menge", async () => {
    const { orderId, receiptId, cement } = await deliveredOrder("30", "0");
    // 4 Sack zurück an den Lieferanten
    const ret = await createSupplierReturn(einkauf(), { goodsReceiptId: receiptId });
    await addSupplierReturnItem(einkauf(), ret.id, { goodsReceiptItemId: ret.receiptLines[0].itemId, quantity: "4", reason: "OVERSTOCK" });
    await shipSupplierReturn(org.ctx("LAGER"), ret.id);

    const a = await createInvoice(einkauf(), { purchaseOrderId: orderId, ...header("T-1") });
    expect(a.lines[0]).toMatchObject({ quantity: "26.000", order: { returnedQuantity: "4.000", openToInvoice: "26.000" } });
    await updateInvoiceItem(einkauf(), a.id, a.lines[0].id, { quantity: "10", unitPrice: "4.25" });
    let v = await getInvoice(einkauf(), a.id);
    await updateInvoice(einkauf(), a.id, { ...header("T-1"), printedGrossTotal: "50.58", version: v.version });
    expect((await submitInvoice(einkauf(), a.id)).status).toBe("APPROVED");

    // Zweite Rechnung: noch 16 offen; 20 berechnet = Mehrmenge 4
    const b = await createInvoice(einkauf(), { purchaseOrderId: orderId, ...header("T-2") });
    expect(b.lines[0]).toMatchObject({ quantity: "16.000", order: { invoicedElsewhere: "10.000", openToInvoice: "16.000" } });
    v = await updateInvoiceItem(einkauf(), b.id, b.lines[0].id, { quantity: "20", unitPrice: "4.25" });
    expect(v.lines[0].deviations[0]).toMatchObject({ code: "QUANTITY_OVER_DELIVERED", amount: "17.00" });

    // Nicht bestellter Artikel
    const foreign = await createProduct(org.ctx(), productInput(org, { name: "Fremdartikel", suppliers: [] }));
    v = await addInvoiceItem(einkauf(), b.id, { productId: foreign.id, quantity: "1", unitPrice: "9.99" });
    expect(v.lines[1]).toMatchObject({ order: null, deviations: [expect.objectContaining({ code: "NOT_ORDERED", amount: "9.99" })] });
    await expect(addInvoiceItem(einkauf(), b.id, { productId: cement.id, quantity: "1", unitPrice: "1" })).rejects.toThrow(/bereits auf der Rechnung/);
    v = await removeInvoiceItem(einkauf(), b.id, v.lines[1].id);
    expect(v.lines).toHaveLength(1);

    // Storno gibt die Rechnungsnummer wieder frei
    await cancelInvoice(einkauf(), b.id, { reason: "Doppelt erfasst" });
    expect((await createInvoice(einkauf(), { purchaseOrderId: orderId, ...header("T-2") })).status).toBe("DRAFT");
  });

  it("serialisiert gleichzeitiges Abschließen zweier Rechnungen zur selben Bestellung", async () => {
    const { orderId } = await deliveredOrder("30", "0");
    const a = await createInvoice(einkauf(), { purchaseOrderId: orderId, ...header("P-1", { printedGrossTotal: "151.73" }) });
    const b = await createInvoice(einkauf(), { purchaseOrderId: orderId, ...header("P-2", { printedGrossTotal: "151.73" }) });
    const [ra, rb] = await Promise.all([submitInvoice(einkauf(), a.id), submitInvoice(einkauf(), b.id)]);
    // Genau eine Rechnung passt, die andere berechnet die Menge doppelt
    expect([ra.status, rb.status].sort()).toEqual(["APPROVED", "PENDING_APPROVAL"]);
  });
});
