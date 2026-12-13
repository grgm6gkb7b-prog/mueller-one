import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { ConflictError, ForbiddenError, ValidationError } from "@/server/errors";
import { createProduct } from "@/modules/products/service";
import { createManualPosting } from "@/modules/inventory/service";
import { ensurePricingSetup, loadPriceLists } from "@/modules/pricing/data";
import { createCustomer } from "@/modules/sales/customers";
import { addSalesItem, cancelSalesOrder, confirmSalesOrder, createSalesOrder, handoverSalesOrder } from "@/modules/sales/orders";
import { addCustomerReturnItem, createCustomerReturn, postCustomerReturn } from "@/modules/returns/customer";
import {
  addToReceipt,
  closeShift,
  completeReceipt,
  createRegister,
  getShift,
  getTerminal,
  listReceipts,
  openShift,
  orderPaymentStatus,
  recordCashMovement,
  removeReceiptLine,
  updateReceiptLine,
  updateRegister,
  voidReceipt,
} from "@/modules/pos/service";
import { receiptPdf, shiftPdf } from "@/modules/pos/pdf";
import { addRelation } from "@/modules/products/relations";
import { setTseForTests, simulatedTse, type Tse } from "@/modules/pos/tse";
import { createTestLocations, createTestOrg, key, productInput, resetDatabase, type TestLocations, type TestOrg } from "../support/fixtures";

let org: TestOrg;
let loc: TestLocations;
const T0 = new Date("2026-12-11T09:00:00.000Z");

beforeEach(async () => {
  await resetDatabase();
  org = await createTestOrg();
  loc = await createTestLocations(org);
  await ensurePricingSetup(org.id);
});
afterEach(() => setTseForTests(null));

async function product(gross: string | null, overrides: Record<string, unknown> = {}) {
  const p = await createProduct(org.ctx(), productInput(org, { defaultLocation: "A-01", ...overrides }));
  if (gross) {
    const { central } = await loadPriceLists(org.id);
    await db.price.create({ data: { organizationId: org.id, priceListId: central.id, productId: p.id, type: "REGULAR", status: "APPROVED", grossPrice: gross, netPrice: (Number(gross) / 1.19).toFixed(4), taxRatePercent: "19", validFrom: new Date("2026-01-01T00:00:00Z"), effectiveFrom: new Date("2026-01-01T00:00:00Z"), createdById: "seed", createdByName: "Test" } });
  }
  return p;
}
const stock = (productId: string, quantity: string, locationId = loc.A) => createManualPosting(org.ctx(), { type: "OPENING_BALANCE", idempotencyKey: key("ob"), productId, locationId, quantity });
const free = async (productId: string, locationId = loc.A) => (await db.stockBalance.findUnique({ where: { productId_locationId_bucket: { productId, locationId, bucket: "UNRESTRICTED" } } }))?.quantity.toFixed(3) ?? "0.000";
const kasse = () => org.ctx("VERKAUF");

async function openRegister(openingFloat = "150") {
  const r = await createRegister(org.ctx("MARKTLEITUNG"), { storeId: loc.storeId, code: "k1", name: "Kasse 1", locationId: loc.B });
  const s = await openShift(kasse(), r.id, { openingFloat }, { now: T0 });
  return { register: r, shift: s };
}

describe("Kasse: Kassen und Schichten", () => {
  it("legt Kassen nur mit Verwaltungsrecht an und erlaubt je Kasse eine offene Schicht", async () => {
    await expect(createRegister(kasse(), { storeId: loc.storeId, code: "K1", name: "Kasse 1" })).rejects.toBeInstanceOf(ForbiddenError);
    const { register, shift } = await openRegister();
    expect(register).toMatchObject({ code: "K1", store: { code: "M01" }, location: { code: "B-01" }, openShift: null });
    expect(shift).toMatchObject({ number: 1, status: "OPEN", openingFloat: "150.00", expectedCash: "150.00" });
    await expect(createRegister(org.ctx("MARKTLEITUNG"), { storeId: loc.storeId, code: "K1", name: "Doppelt" })).rejects.toThrow(/bereits vergeben/);
    await expect(openShift(kasse(), register.id, { openingFloat: "100" })).rejects.toThrow(/bereits geöffnet/);
    await expect(updateRegister(org.ctx("MARKTLEITUNG"), register.id, { name: "Kasse 1", locationId: null, isActive: false })).rejects.toThrow(/Tagesabschluss/);
    await expect(openShift(org.ctx("LAGER"), register.id, { openingFloat: "100" })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("verlangt eine geöffnete Kasse zum Kassieren", async () => {
    const p = await product("4.99");
    const r = await createRegister(org.ctx(), { storeId: loc.storeId, code: "K2", name: "Kasse 2" });
    await expect(addToReceipt(kasse(), r.id, { code: p.fields.articleNumber })).rejects.toThrow(/nicht geöffnet/);
  });
});

describe("Kasse: Verkauf", () => {
  it("scannt Artikel, kassiert bar mit Rückgeld, bucht den Bestand aus und signiert in der TSE", async () => {
    const screws = await product("4.99", { name: "Spax 4x40" });
    const cement = await product("9.50", { name: "Zement 25 kg", defaultLocation: "Außen-10" });
    await stock(screws.id, "20");
    await stock(cement.id, "10", loc.OUT);
    const { register } = await openRegister();
    const gtin = (await db.productBarcode.findFirstOrThrow({ where: { productId: screws.id, isPrimary: true } })).code;

    let b = await addToReceipt(kasse(), register.id, { code: gtin }, { now: T0 });
    expect(b).toMatchObject({ number: "K1-000002", status: "OPEN", total: "4.99", tse: { mode: "SIMULATION", status: "STARTED", txNumber: 2 } });
    b = await addToReceipt(kasse(), register.id, { code: gtin, quantity: "2" }, { now: T0 });
    expect(b.lines).toHaveLength(1);
    expect(b.lines[0]).toMatchObject({ quantity: "3.000", gross: "14.97" });
    b = await addToReceipt(kasse(), register.id, { code: cement.fields.articleNumber.toLowerCase(), quantity: "2" }, { now: T0 });
    expect(b.total).toBe("33.97");
    b = await updateReceiptLine(kasse(), b.id, b.lines[1].id, { quantity: "2", discountPercent: "10" });
    expect(b.lines[1].gross).toBe("17.10");
    expect(b.total).toBe("32.07");
    await expect(addToReceipt(kasse(), register.id, { code: "4000000000000" })).rejects.toThrow(/Kein Artikel/);

    await expect(completeReceipt(kasse(), b.id, { payments: [{ method: "CASH", amount: "30" }] })).rejects.toBeInstanceOf(ValidationError);
    const done = await completeReceipt(kasse(), b.id, { payments: [{ method: "CASH", amount: "32,07", tendered: "50" }] }, { now: T0 });
    expect(done).toMatchObject({ status: "COMPLETED", total: "32.07", changeGiven: "17.93", replayed: false, tse: { status: "SIGNED", signatureCounter: 2, processData: "Beleg^32.07_0.00_0.00_0.00_0.00^32.07:Bar" } });
    expect(done.tse.signature).toBeTruthy();
    expect(done.tse.qrCode).toMatch(/^V0;/);
    expect(done.taxGroups).toEqual([{ ratePercent: "19.00", gross: "32.07", net: "26.95", tax: "5.12" }]);
    expect(await free(screws.id)).toBe("17.000");
    expect(await free(cement.id, loc.OUT)).toBe("8.000");
    const posting = await db.stockPosting.findUniqueOrThrow({ where: { id: done.postingId! } });
    expect(posting).toMatchObject({ type: "SALE", sourceType: "PosReceipt", sourceId: b.id });

    // Wiederholung (Doppelklick) bucht nicht doppelt
    const again = await completeReceipt(kasse(), b.id, { payments: [{ method: "CASH", amount: "32.07", tendered: "50" }] });
    expect(again.replayed).toBe(true);
    expect(await free(screws.id)).toBe("17.000");

    // Bon ist unveränderlich (Trigger)
    await expect(db.posReceipt.update({ where: { id: b.id }, data: { totalGross: "1.00" } })).rejects.toThrow(/unveränderlich/);
    await expect(db.posReceiptLine.update({ where: { id: b.lines[0].id }, data: { quantity: "1" } })).rejects.toThrow(/nur im offenen Kassenbeleg/);
    await expect(db.posReceipt.delete({ where: { id: b.id } })).rejects.toThrow(/nicht gelöscht/);

    // Nächster Bon bekommt die nächste Nummer, Kartenzahlung
    const b2 = await addToReceipt(kasse(), register.id, { code: gtin }, { now: T0 });
    expect(b2.number).toBe("K1-000003");
    const d2 = await completeReceipt(kasse(), b2.id, { payments: [{ method: "CARD", amount: "4.99" }] }, { now: T0 });
    expect(d2.tse.processData).toBe("Beleg^4.99_0.00_0.00_0.00_0.00^4.99:Unbar");
    expect((await listReceipts(kasse(), { registerId: register.id })).map((r) => r.number)).toEqual(["K1-000003", "K1-000002", "K1-000001"]);

    const pdf = await receiptPdf(kasse(), b.id);
    expect(pdf.pdf.subarray(0, 4).toString()).toBe("%PDF");
  });

  it("verkauft gesperrte Artikel und Artikel ohne Preis nicht", async () => {
    const blocked = await product("5.00");
    await db.product.update({ where: { id: blocked.id }, data: { status: "BLOCKED" } });
    const noPrice = await product(null);
    const { register } = await openRegister();
    await expect(addToReceipt(kasse(), register.id, { code: blocked.fields.articleNumber })).rejects.toThrow(/gesperrt/);
    // Mit Ersatzartikel nennt die Meldung den Nachfolger
    const successor = await product("6.00");
    await addRelation(org.ctx(), blocked.id, { relatedProductId: successor.id, type: "REPLACEMENT" });
    await expect(addToReceipt(kasse(), register.id, { code: blocked.fields.articleNumber })).rejects.toThrow(new RegExp(`Vorschlag: ${successor.fields.articleNumber}`));
    await expect(addToReceipt(kasse(), register.id, { code: noPrice.fields.articleNumber })).rejects.toThrow(/keinen gültigen Verkaufspreis/);
  });

  it("bricht einen Bon ab: keine Buchung, Nummer bleibt, TSE-Abbruch wird signiert", async () => {
    const p = await product("4.99");
    await stock(p.id, "5");
    const { register } = await openRegister();
    const b = await addToReceipt(kasse(), register.id, { code: p.fields.articleNumber }, { now: T0 });
    await expect(voidReceipt(kasse(), b.id, { reason: "" })).rejects.toBeInstanceOf(ValidationError);
    const v = await voidReceipt(kasse(), b.id, { reason: "Kunde hat es sich anders überlegt" }, { now: T0 });
    expect(v).toMatchObject({ status: "VOIDED", voidReason: "Kunde hat es sich anders überlegt", tse: { status: "SIGNED", processData: "AVBelegabbruch^4.99_0.00_0.00_0.00_0.00^" } });
    expect(await free(p.id)).toBe("5.000");
    await expect(completeReceipt(kasse(), b.id, { payments: [{ method: "CASH", amount: "4.99" }] })).rejects.toBeInstanceOf(ConflictError);
    const next = await addToReceipt(kasse(), register.id, { code: p.fields.articleNumber });
    expect(next.number).toBe("K1-000003");
  });

  it("kassiert bei TSE-Ausfall weiter und vermerkt den Ausfall", async () => {
    const p = await product("4.99");
    await stock(p.id, "5");
    const { register } = await openRegister();
    const broken: Tse = { mode: "SIMULATION", start: async () => { throw new Error("TSE nicht erreichbar"); }, finish: async () => { throw new Error("TSE nicht erreichbar"); } };
    setTseForTests(broken);
    const b = await addToReceipt(kasse(), register.id, { code: p.fields.articleNumber }, { now: T0 });
    expect(b.tse).toMatchObject({ status: "FAILED", error: "TSE nicht erreichbar" });
    const done = await completeReceipt(kasse(), b.id, { payments: [{ method: "CASH", amount: "4.99" }] }, { now: T0 });
    expect(done).toMatchObject({ status: "COMPLETED", tse: { status: "FAILED", signature: null } });
    expect(await free(p.id)).toBe("4.000");
    // Ausfall erst beim Abschluss
    setTseForTests({ ...simulatedTse(), finish: async () => { throw new Error("Zeitüberschreitung"); } });
    const b2 = await addToReceipt(kasse(), register.id, { code: p.fields.articleNumber }, { now: T0 });
    const d2 = await completeReceipt(kasse(), b2.id, { payments: [{ method: "CARD", amount: "4.99" }] }, { now: T0 });
    expect(d2.tse).toMatchObject({ status: "FAILED", error: "Zeitüberschreitung" });
    const pdf = await receiptPdf(kasse(), d2.id);
    expect(pdf.pdf.length).toBeGreaterThan(500);
  });
});

describe("Kasse: Kundenaufträge und Retouren", () => {
  async function order(productId: string) {
    const c = await createCustomer(kasse(), { name: "Bauunternehmen Gartenweg GmbH", type: "BUSINESS" });
    const o = await createSalesOrder(kasse(), { customerId: c.id }, { now: T0 });
    await addSalesItem(kasse(), o.id, { productId, quantity: "10", discountPercent: "10" }, { now: T0 });
    return confirmSalesOrder(kasse(), o.id, {}, { now: T0 });
  }

  it("bezahlt einen Kundenauftrag ohne Bestandsbuchung und verhindert doppelte Zahlung", async () => {
    const cement = await product("10.00", { name: "Zement 25 kg" });
    await stock(cement.id, "20");
    const o = await order(cement.id);
    const { register } = await openRegister();
    await expect(addToReceipt(kasse(), register.id, { orderNumber: "KA-1999-99999" })).rejects.toThrow(/nicht gefunden/);

    const b = await addToReceipt(kasse(), register.id, { orderNumber: o.number }, { now: T0 });
    expect(b.lines).toEqual([expect.objectContaining({ kind: "ORDER_PAYMENT", gross: "90.00", taxRatePercent: "19.00", order: { id: o.id, number: o.number } })]);
    expect(b.customer?.name).toBe("Bauunternehmen Gartenweg GmbH");
    await expect(addToReceipt(kasse(), register.id, { orderNumber: o.number })).rejects.toThrow(/schon auf diesem Bon/);
    const before = await free(cement.id);
    const done = await completeReceipt(kasse(), b.id, { payments: [{ method: "CARD", amount: "90" }] }, { now: T0 });
    expect(done.postingId).toBeNull();
    expect(await free(cement.id)).toBe(before);
    expect(await orderPaymentStatus(kasse(), o.id)).toMatchObject({ due: "90.00", paid: "90.00", open: "0.00", receipts: [{ number: done.number, amount: "90.00" }] });
    await expect(addToReceipt(kasse(), register.id, { orderNumber: o.number })).rejects.toThrow(/bereits vollständig bezahlt/);

    // Ausgabe bucht den Bestand einmal (A28)
    await handoverSalesOrder(org.ctx("LAGER"), o.id, { idempotencyKey: key("out"), lines: [{ itemId: o.items[0].id, quantity: "4" }] }, { now: T0 });
    expect(await free(cement.id)).toBe("10.000");
    // Rest storniert: Rückzahlung des nicht ausgegebenen Teils
    await cancelSalesOrder(kasse(), o.id, { reason: "Kunde braucht den Rest nicht" }, { now: T0 });
    const refund = await addToReceipt(kasse(), register.id, { orderNumber: o.number }, { now: T0 });
    expect(refund.lines[0]).toMatchObject({ gross: "-54.00", text: expect.stringMatching(/^Rückzahlung/) });
    const paidBack = await completeReceipt(kasse(), refund.id, { payments: [{ method: "CASH", amount: "-54" }] }, { now: T0 });
    expect(paidBack.total).toBe("-54.00");
    expect(await orderPaymentStatus(kasse(), o.id)).toMatchObject({ due: "36.00", paid: "36.00", open: "0.00" });
  });

  it("weist eine Zahlung ab, wenn derselbe Auftrag inzwischen an einer anderen Kasse bezahlt wurde", async () => {
    const p = await product("10.00");
    await stock(p.id, "20");
    const o = await order(p.id);
    const { register } = await openRegister();
    const r2 = await createRegister(org.ctx(), { storeId: loc.storeId, code: "K2", name: "Kasse 2" });
    await openShift(kasse(), r2.id, { openingFloat: "0" });
    const a = await addToReceipt(kasse(), register.id, { orderNumber: o.number });
    const b = await addToReceipt(kasse(), r2.id, { orderNumber: o.number });
    await completeReceipt(kasse(), a.id, { payments: [{ method: "CARD", amount: "90" }] });
    await expect(completeReceipt(kasse(), b.id, { payments: [{ method: "CARD", amount: "90" }] })).rejects.toThrow(/hat sich geändert/);
    const cleaned = await removeReceiptLine(kasse(), b.id, b.lines[0].id);
    expect(cleaned.lines).toHaveLength(0);
  });

  it("erstattet eine gebuchte Kundenretoure genau einmal", async () => {
    const p = await product("10.00");
    await stock(p.id, "5");
    const { register } = await openRegister();
    const kr = await createCustomerReturn(kasse(), { customerName: "Laufkundschaft" }, { now: T0 });
    await addCustomerReturnItem(kasse(), kr.id, { productId: p.id, quantity: "2", reason: "NOT_NEEDED", condition: "RESALEABLE", locationId: loc.A });
    await expect(addToReceipt(kasse(), register.id, { returnNumber: kr.number })).rejects.toThrow(/noch nicht gebucht/);
    await postCustomerReturn(kasse(), kr.id, { now: T0 });
    expect(await free(p.id)).toBe("7.000");

    const b = await addToReceipt(kasse(), register.id, { returnNumber: kr.number }, { now: T0 });
    expect(b.lines[0]).toMatchObject({ kind: "RETURN_REFUND", gross: "-20.00", customerReturn: { number: kr.number } });
    // Abbruch gibt den Anspruch frei
    await voidReceipt(kasse(), b.id, { reason: "falsche Kasse" });
    const b2 = await addToReceipt(kasse(), register.id, { returnNumber: kr.number }, { now: T0 });
    await expect(completeReceipt(kasse(), b2.id, { payments: [{ method: "CASH", amount: "-20", tendered: "0" }] })).resolves.toMatchObject({ status: "COMPLETED", total: "-20.00", changeGiven: "0.00" });
    expect(await free(p.id)).toBe("7.000");
    await expect(addToReceipt(kasse(), register.id, { returnNumber: kr.number })).rejects.toThrow(/bereits mit Bon K1-000003 erstattet/);
    // Datenbank verhindert eine zweite Erstattung auch ohne Service
    const b3 = await addToReceipt(kasse(), register.id, { code: p.fields.articleNumber });
    await expect(db.posReceiptLine.create({ data: { receiptId: b3.id, lineNo: 9, kind: "RETURN_REFUND", productId: p.id, customerReturnItemId: b2.lines[0].id ? (await db.posReceiptLine.findUniqueOrThrow({ where: { id: b2.lines[0].id } })).customerReturnItemId! : "", text: "x", quantity: "1", unitPrice: "10", taxRatePercent: "19", gross: "-10" } })).rejects.toThrow();
  });
});

describe("Kasse: Einlage, Entnahme und Tagesabschluss", () => {
  it("rechnet den Soll-Bestand, schließt mit Z-Bon und Differenz und sperrt die Schicht", async () => {
    const p = await product("20.00");
    await stock(p.id, "10");
    const { register, shift } = await openRegister("150");
    const b = await addToReceipt(kasse(), register.id, { code: p.fields.articleNumber, quantity: "2" }, { now: T0 });
    await completeReceipt(kasse(), b.id, { payments: [{ method: "CASH", amount: "40", tendered: "50" }] }, { now: T0 });
    const b2 = await addToReceipt(kasse(), register.id, { code: p.fields.articleNumber }, { now: T0 });
    await completeReceipt(kasse(), b2.id, { payments: [{ method: "CARD", amount: "20" }] }, { now: T0 });
    const cashIn = await recordCashMovement(kasse(), register.id, { kind: "CASH_IN", amount: "50", reason: "Wechselgeld nachgelegt" }, { now: T0 });
    expect(cashIn).toMatchObject({ kind: "CASH_IN", status: "COMPLETED", tse: { status: "SIGNED", processData: "AVTransfer^0.00_0.00_0.00_0.00_0.00^50.00:Bar" } });
    await expect(recordCashMovement(kasse(), register.id, { kind: "CASH_OUT", amount: "1000", reason: "Bank" })).rejects.toThrow(/nur 240,00/);
    await recordCashMovement(kasse(), register.id, { kind: "CASH_OUT", amount: "200", reason: "Bankeinzahlung" }, { now: T0 });

    // Offener Bon verhindert den Abschluss
    const pending = await addToReceipt(kasse(), register.id, { code: p.fields.articleNumber });
    await expect(closeShift(kasse(), shift.id, { countedCash: "40" })).rejects.toThrow(/noch ein Bon in Erfassung/);
    await voidReceipt(kasse(), pending.id, { reason: "Test" });

    const x = await getShift(kasse(), shift.id);
    expect(x.report).toMatchObject({ receipts: 2, voided: 1, salesGross: "60.00", byMethod: { cash: "40.00", card: "20.00" }, cashIn: "50.00", cashOut: "200.00", expectedCash: "40.00" });
    const z = await closeShift(kasse(), shift.id, { countedCash: "38,50", note: "Münzrolle fehlt" }, { now: T0 });
    expect(z).toMatchObject({ status: "CLOSED", expectedCash: "40.00", countedCash: "38.50", difference: "-1.50", closeNote: "Münzrolle fehlt" });
    // Anfangsbestand und Kassendifferenz sind eigene, TSE-signierte Vorgänge (DSFinV-K)
    const special = await db.posReceipt.findMany({ where: { shiftId: shift.id, kind: { in: ["OPENING_FLOAT", "CASH_DIFFERENCE"] } }, include: { payments: true }, orderBy: { createdAt: "asc" } });
    expect(special.map((r) => [r.kind, r.status, r.tseStatus, r.totalGross.toFixed(2), r.payments[0]?.method, r.payments[0]?.amount.toFixed(2)])).toEqual([
      ["OPENING_FLOAT", "COMPLETED", "SIGNED", "150.00", "CASH", "150.00"],
      ["CASH_DIFFERENCE", "COMPLETED", "SIGNED", "-1.50", "CASH", "-1.50"],
    ]);
    expect(special[1]!.tseProcessData).toBe("AVSonstiger^0.00_0.00_0.00_0.00_0.00^-1.50:Bar");
    expect((await getShift(kasse(), shift.id)).report).toMatchObject({ expectedCash: "40.00", salesGross: "60.00" });
    await expect(closeShift(kasse(), shift.id, { countedCash: "40" })).rejects.toThrow(/bereits erstellt/);
    await expect(db.cashShift.update({ where: { id: shift.id }, data: { countedCash: "40" } })).rejects.toThrow(/unveränderlich/);
    await expect(addToReceipt(kasse(), register.id, { code: p.fields.articleNumber })).rejects.toThrow(/nicht geöffnet/);
    const t = await getTerminal(kasse(), register.id);
    expect(t).toMatchObject({ shift: null, receipt: null });
    const next = await openShift(kasse(), register.id, { openingFloat: "38.50" });
    expect(next.number).toBe(2);
    const pdf = await shiftPdf(kasse(), shift.id);
    expect(pdf.fileName).toMatch(/Z-Bon/);
  });
});
