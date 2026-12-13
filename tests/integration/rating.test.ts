import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { createProduct } from "@/modules/products/service";
import { createReceipt, postReceipt, scanReceiptItem } from "@/modules/receiving/service";
import { addOrderItem, createOrder, markOrdered, submitOrder } from "@/modules/purchasing/orders";
import { createInvoice, getInvoice, submitInvoice, updateInvoice, updateInvoiceItem } from "@/modules/purchasing/invoices";
import { addSupplierReturnItem, createSupplierReturn, shipSupplierReturn } from "@/modules/returns/supplier";
import { rankSuppliers, supplierRating } from "@/modules/purchasing/rating";
import { createTestLocations, createTestOrg, productInput, resetDatabase, type TestLocations, type TestOrg } from "../support/fixtures";

let org: TestOrg;
let loc: TestLocations;
const einkauf = () => org.ctx("EINKAUF");
const period = { from: "2026-11-01", to: "2026-12-31" };

beforeEach(async () => {
  await resetDatabase();
  org = await createTestOrg();
  loc = await createTestLocations(org);
});

/** Bestellung über 1 Palette (40 Sack) mit Wunschtermin; Lieferung zum Zeitpunkt `at` */
async function delivery(supplier: string, due: string, at: Date, ok: string, damaged = "0") {
  const product = await createProduct(org.ctx(), productInput(org, { name: `Zement ${due} ${ok}`, suppliers: [{ supplierId: org.suppliers[supplier], supplierArticleNumber: null, isPreferred: true, listPurchasePrice: "4.25", minOrderQuantity: null, leadTimeDays: 3 }] }));
  const clock = { now: new Date(at.getTime() - 5 * 86_400_000) };
  const o = await createOrder(einkauf(), { supplierId: org.suppliers[supplier], deliveryLocationId: loc.OUT, expectedDeliveryDate: due }, clock);
  await addOrderItem(einkauf(), o.id, { productId: product.id, orderQuantity: "1" }, clock);
  await submitOrder(einkauf(), o.id, clock);
  await markOrdered(einkauf(), o.id, clock);
  const gr = await createReceipt(org.ctx("LAGER"), { supplierId: org.suppliers[supplier], deliveryNoteNumber: `LS-${due}`, locationId: loc.A, purchaseOrderId: o.id }, { now: at });
  if (ok !== "0") await scanReceiptItem(org.ctx("LAGER"), gr.id, { productId: product.id, quantity: ok });
  if (damaged !== "0") await scanReceiptItem(org.ctx("LAGER"), gr.id, { productId: product.id, quantity: damaged, damaged: true });
  await postReceipt(org.ctx("LAGER"), gr.id, { now: at });
  return { productId: product.id, orderId: o.id, receiptId: gr.id };
}

describe("Lieferantenbewertung", () => {
  it("bewertet Termin, Menge, Qualität und Rechnung aus den Belegen und bildet die Rangliste", async () => {
    // L1: pünktlich und genau (zweimal) → A
    await delivery("L1", "2026-11-10", new Date("2026-11-10T08:00:00Z"), "40");
    await delivery("L1", "2026-12-05", new Date("2026-12-04T08:00:00Z"), "40");
    // L2: zwei Tage zu spät, 36 statt 40, davon 2 beschädigt; dazu eine Mängelretoure und eine Rechnung mit Mehrpreis
    const late = await delivery("L2", "2026-12-08", new Date("2026-12-10T09:00:00Z"), "34", "2");
    const ret = await createSupplierReturn(einkauf(), { goodsReceiptId: late.receiptId }, { now: new Date("2026-12-11T09:00:00Z") });
    await addSupplierReturnItem(einkauf(), ret.id, { goodsReceiptItemId: ret.receiptLines[0].itemId, quantity: "2", reason: "DEFECT" });
    await shipSupplierReturn(org.ctx("LAGER"), ret.id, { now: new Date("2026-12-11T10:00:00Z") });
    const inv = await createInvoice(einkauf(), { purchaseOrderId: late.orderId, supplierInvoiceNumber: "R-1", invoiceDate: "2026-12-12" }, { now: new Date("2026-12-12T09:00:00Z") });
    await updateInvoiceItem(einkauf(), inv.id, inv.lines[0].id, { quantity: "36", unitPrice: "4.60" });
    const draft = await getInvoice(einkauf(), inv.id);
    await updateInvoice(einkauf(), inv.id, { supplierInvoiceNumber: "R-1", invoiceDate: "2026-12-12", printedGrossTotal: draft.match.gross, version: draft.version });
    expect((await submitInvoice(einkauf(), inv.id, { now: new Date("2026-12-12T10:00:00Z") })).status).toBe("PENDING_APPROVAL");

    const r = await rankSuppliers(einkauf(), period);
    expect(r.rows.map((x) => [x.rank, x.supplier.supplierNumber, x.rating.grade])).toEqual([[1, "L1", "A"], [2, "L2", "C"]]);
    expect(r.rows[0]!.rating).toMatchObject({ score: "100.0", provisional: false, incidentCount: 0 });

    const d = await supplierRating(einkauf(), org.suppliers.L2!, period);
    const c = Object.fromEntries(d.rating.criteria.map((x) => [x.key, [x.good, x.total]]));
    expect(c).toEqual({ onTime: [0, 1], quantity: [0, 1], quality: [0, 2], invoice: [0, 1] });
    expect(d.rating.score).toBe("0.0");
    expect(d.rating.avgDelayDays).toBe("2.0");
    expect(d.rating.incidents.map((i) => i.kind)).toEqual(["INVOICE", "RETURN", "LATE", "QUANTITY", "QUALITY"]);
    expect(d.rating.incidents.find((i) => i.kind === "QUANTITY")!.message).toMatch(/36 statt 40 geliefert \(Unterlieferung 4\)/);
    expect(d.rating.incidents.find((i) => i.kind === "LATE")!.ref).toEqual({ type: "order", id: late.orderId });
    expect(Number(d.rating.invoiceDeviationAmount)).toBeGreaterThan(0);
    expect(d.trend).toHaveLength(12);
    expect(d.trend.at(-1)).toMatchObject({ month: "2026-12", score: "0.0" });
  });

  it("Zeitraum, vorläufige Bewertung, Berechtigung und Mandantentrennung", async () => {
    await delivery("L1", "2026-11-10", new Date("2026-11-12T08:00:00Z"), "40");
    // Nur ein Beleg im Zeitraum → vorläufig, ohne Rang
    const r = await rankSuppliers(einkauf(), period);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ rank: null, rating: { provisional: true, grade: "C" } });
    // Außerhalb des Zeitraums keine Daten
    expect((await rankSuppliers(einkauf(), { from: "2026-12-01", to: "2026-12-31" })).rows).toEqual([]);
    expect((await supplierRating(einkauf(), org.suppliers.L1!, { from: "2026-12-01", to: "2026-12-31" })).rating.score).toBeNull();

    await expect(rankSuppliers(einkauf(), { from: "2026-12-31", to: "2026-12-01" })).rejects.toBeInstanceOf(ValidationError);
    await expect(rankSuppliers(org.ctx("VERKAUF"))).rejects.toBeInstanceOf(ForbiddenError);
    const other = await createTestOrg("Anderer Markt");
    await expect(supplierRating(other.ctx("EINKAUF"), org.suppliers.L1!)).rejects.toBeInstanceOf(NotFoundError);
    await expect(supplierRating(einkauf(), "kein-uuid")).rejects.toBeInstanceOf(NotFoundError);
    expect(await db.auditLog.count({ where: { entityType: "SupplierRating" } })).toBe(0);
  });
});
