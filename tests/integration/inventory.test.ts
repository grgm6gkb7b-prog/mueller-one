import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { ConflictError, ForbiddenError, InsufficientStockError, ValidationError } from "@/server/errors";
import { createProduct } from "@/modules/products/service";
import { createManualPosting, getProductStock, listPostings, listStock, reversePosting } from "@/modules/inventory/service";
import { closeReservation, createReservation, listReservations, releaseExpiredReservations } from "@/modules/inventory/reservations";
import { updateInventorySettings } from "@/modules/inventory/settings";
import { createTestLocations, createTestOrg, key, productInput, resetDatabase, type TestLocations, type TestOrg } from "../support/fixtures";

let org: TestOrg;
let loc: TestLocations;

beforeEach(async () => {
  await resetDatabase();
  org = await createTestOrg();
  loc = await createTestLocations(org);
});

async function product(overrides: Record<string, unknown> = {}) {
  return createProduct(org.ctx(), productInput(org, overrides));
}

async function stockOf(productId: string) {
  return (await getProductStock(org.ctx(), productId)).totals;
}

async function opening(productId: string, quantity: string, locationId = loc.A) {
  return createManualPosting(org.ctx(), { idempotencyKey: key(), type: "OPENING_BALANCE", productId, locationId, quantity });
}

/** Bestand aus dem Ledger neu berechnen und mit stock_balances vergleichen */
async function assertLedgerMatchesBalances() {
  const diff = await db.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM (
      SELECT product_id, location_id, bucket, sum(quantity) AS q FROM stock_movements GROUP BY 1, 2, 3
    ) m FULL JOIN stock_balances b USING (product_id, location_id, bucket)
    WHERE coalesce(m.q, 0) <> coalesce(b.quantity, 0)`;
  expect(Number(diff[0].n)).toBe(0);
}

describe("Stock Movement Ledger", () => {
  it("bucht Anfangsbestand, Verkauf, Umlagerung und Bestandsarten", async () => {
    const p = await product();
    await opening(p.id, "100");
    await createManualPosting(org.ctx("LAGER"), { idempotencyKey: key(), type: "SALE", productId: p.id, locationId: loc.A, quantity: "3" });
    await createManualPosting(org.ctx("LAGER"), { idempotencyKey: key(), type: "TRANSFER", productId: p.id, locationId: loc.A, toLocationId: loc.OUT, quantity: "40" });
    await createManualPosting(org.ctx("LAGER"), { idempotencyKey: key(), type: "STATUS_CHANGE", productId: p.id, locationId: loc.OUT, fromBucket: "UNRESTRICTED", toBucket: "DAMAGED", quantity: "2", reason: "Sack gerissen" });
    await createManualPosting(org.ctx("LAGER"), { idempotencyKey: key(), type: "WRITE_OFF", productId: p.id, locationId: loc.OUT, fromBucket: "DAMAGED", quantity: "2", reason: "Entsorgt" });
    await createManualPosting(org.ctx("LAGER"), { idempotencyKey: key(), type: "CUSTOMER_RETURN", productId: p.id, locationId: loc.A, quantity: "1", toBucket: "BLOCKED" });

    const s = await getProductStock(org.ctx(), p.id);
    expect(s.totals).toMatchObject({ book: "96.000", UNRESTRICTED: "95.000", BLOCKED: "1.000", DAMAGED: "0.000", RESERVED: "0.000" });
    expect(s.locations.map((l) => [l.label.split(" · ").pop(), l.book])).toEqual([
      ["Außen-10", "38.000"],
      ["A-01", "58.000"],
    ]);
    expect(s.movements).toHaveLength(8);
    await assertLedgerMatchesBalances();

    const list = await listStock(org.ctx(), {});
    expect(list.items.find((i) => i.id === p.id)).toMatchObject({ book: "96.000", free: "95.000", blocked: "1.000", locations: 2 });
    expect((await listPostings(org.ctx(), { productId: p.id })).total).toBe(6);
  });

  it("verlangt einen Grund bei Abschrift, Bruch und Diebstahl", async () => {
    const p = await product();
    const e = await createManualPosting(org.ctx(), { idempotencyKey: key(), type: "BREAKAGE", productId: p.id, locationId: loc.A, quantity: "1" }).catch((x) => x);
    expect(e).toBeInstanceOf(ValidationError);
    expect((e as ValidationError).fieldErrors.reason).toBeDefined();
  });

  it("prüft Nachkommastellen je Einheit (keine stillschweigende Rundung)", async () => {
    const p = await product();
    const e = await createManualPosting(org.ctx(), { idempotencyKey: key(), type: "OPENING_BALANCE", productId: p.id, locationId: loc.A, quantity: "1,5" }).catch((x) => x);
    expect(e).toBeInstanceOf(ValidationError);
    expect((e as ValidationError).message).toMatch(/nur ganze Mengen/);

    await db.productUnit.update({ where: { id: org.units.M }, data: { decimals: 2 } });
    const cable = await product({ baseUnitId: org.units.M, salesUnitId: org.units.M, purchaseUnitId: null, purchaseUnitFactor: null });
    await createManualPosting(org.ctx(), { idempotencyKey: key(), type: "OPENING_BALANCE", productId: cable.id, locationId: loc.A, quantity: "12,75" });
    expect((await stockOf(cable.id)).book).toBe("12.750");
    await expect(createManualPosting(org.ctx(), { idempotencyKey: key(), type: "SALE", productId: cable.id, locationId: loc.A, quantity: "0.125" })).rejects.toThrow(/Höchstens 2 Nachkommastellen/);
  });

  it("ist unveränderlich: kein UPDATE/DELETE im Ledger, keine direkte Bestandsänderung", async () => {
    const p = await product();
    const r = await opening(p.id, "10");
    const m = await db.stockMovement.findFirstOrThrow({ where: { postingId: r.postingId } });
    await expect(db.stockMovement.update({ where: { id: m.id }, data: { quantity: "99" } })).rejects.toThrow(/schreibgeschützt/);
    await expect(db.stockMovement.delete({ where: { id: m.id } })).rejects.toThrow(/schreibgeschützt/);
    await expect(db.stockPosting.update({ where: { id: r.postingId }, data: { reason: "x" } })).rejects.toThrow(/schreibgeschützt/);
    await expect(db.$executeRaw`UPDATE stock_balances SET quantity = 1000 WHERE product_id = ${p.id}::uuid`).rejects.toThrow(/nur über Buchungen/);
    await expect(db.$executeRaw`DELETE FROM stock_balances WHERE product_id = ${p.id}::uuid`).rejects.toThrow(/nur über Buchungen/);
    expect((await stockOf(p.id)).book).toBe("10.000");
  });

  it("storniert manuelle Buchungen nur per Gegenbuchung und nur einmal", async () => {
    const p = await product();
    await opening(p.id, "10");
    const sale = await createManualPosting(org.ctx(), { idempotencyKey: key(), type: "THEFT", productId: p.id, locationId: loc.A, quantity: "4", reason: "Diebstahl festgestellt" });
    await expect(reversePosting(org.ctx("LAGER"), sale.postingId, { reason: "Irrtum" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(reversePosting(org.ctx(), sale.postingId, {})).rejects.toBeInstanceOf(ValidationError);
    const rev = await reversePosting(org.ctx(), sale.postingId, { reason: "Ware wieder aufgetaucht" });
    expect(rev.posting).toMatchObject({ type: "REVERSAL", reversalOfId: sale.postingId });
    expect(rev.posting.lines[0].quantity).toBe("4.000");
    expect((await stockOf(p.id)).book).toBe("10.000");
    // Wiederholung liefert dasselbe Storno, keine zweite Gegenbuchung
    const again = await reversePosting(org.ctx(), sale.postingId, { reason: "Ware wieder aufgetaucht" });
    expect(again).toMatchObject({ postingId: rev.postingId, replayed: true });
    await expect(reversePosting(org.ctx(), rev.postingId, { reason: "x" })).rejects.toBeInstanceOf(ConflictError);
    expect(await db.stockPosting.count({ where: { reversalOfId: sale.postingId } })).toBe(1);
    // Ursprünglicher Beleg bleibt unverändert sichtbar
    const original = (await listPostings(org.ctx(), { type: "THEFT" })).items[0];
    expect(original).toMatchObject({ id: sale.postingId, reversedById: rev.postingId, reversible: false });
    await assertLedgerMatchesBalances();
  });
});

describe("Idempotenz", () => {
  it("doppelte Übermittlung ergibt genau eine Buchung", async () => {
    const p = await product();
    const k = key();
    const input = { idempotencyKey: k, type: "OPENING_BALANCE", productId: p.id, locationId: loc.A, quantity: "25" };
    const first = await createManualPosting(org.ctx(), input);
    const second = await createManualPosting(org.ctx(), input);
    expect(first.replayed).toBe(false);
    expect(second).toMatchObject({ postingId: first.postingId, replayed: true });
    // Gleichzeitig mehrfach gesendet (z. B. Scanner oder Netzwerk-Wiederholung)
    const k2 = key();
    const parallel = await Promise.all(Array.from({ length: 8 }, () => createManualPosting(org.ctx(), { ...input, idempotencyKey: k2, quantity: "5" })));
    expect(new Set(parallel.map((r) => r.postingId)).size).toBe(1);
    expect(parallel.filter((r) => !r.replayed)).toHaveLength(1);
    expect((await stockOf(p.id)).book).toBe("30.000");
    expect(await db.stockPosting.count()).toBe(2);
  });

  it("weist einen wiederverwendeten Schlüssel mit anderem Inhalt ab", async () => {
    const p = await product();
    const k = key();
    await createManualPosting(org.ctx(), { idempotencyKey: k, type: "OPENING_BALANCE", productId: p.id, locationId: loc.A, quantity: "25" });
    const e = await createManualPosting(org.ctx(), { idempotencyKey: k, type: "OPENING_BALANCE", productId: p.id, locationId: loc.A, quantity: "26" }).catch((x) => x);
    expect(e).toBeInstanceOf(ConflictError);
    expect((e as ConflictError).details).toMatchObject({ reason: "IDEMPOTENCY_MISMATCH" });
    expect((await stockOf(p.id)).book).toBe("25.000");
  });
});

describe("Nebenläufigkeit", () => {
  it("verliert bei gleichzeitigen Buchungen auf denselben Artikel keine Mengen", async () => {
    const p = await product();
    await opening(p.id, "100");
    await Promise.all([
      ...Array.from({ length: 15 }, () => createManualPosting(org.ctx(), { idempotencyKey: key(), type: "SALE", productId: p.id, locationId: loc.A, quantity: "2" })),
      ...Array.from({ length: 5 }, () => createManualPosting(org.ctx(), { idempotencyKey: key(), type: "CUSTOMER_RETURN", productId: p.id, locationId: loc.A, quantity: "1" })),
      ...Array.from({ length: 5 }, () => createManualPosting(org.ctx(), { idempotencyKey: key(), type: "TRANSFER", productId: p.id, locationId: loc.A, toLocationId: loc.B, quantity: "1" })),
    ]);
    const s = await stockOf(p.id);
    expect(s.book).toBe("75.000"); // 100 − 30 + 5
    await assertLedgerMatchesBalances();
  });

  it("lässt bei Sperre negativer Bestände nur so viele Abgänge zu, wie Bestand da ist", async () => {
    await updateInventorySettings(org.ctx(), { negativeStockPolicy: "BLOCK", receiptLabelMode: "NONE", auditApprovalThreshold: "500", defaultReceivingLocationId: null });
    const p = await product();
    await opening(p.id, "5");
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => createManualPosting(org.ctx(), { idempotencyKey: key(), type: "SALE", productId: p.id, locationId: loc.A, quantity: "1" })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(5);
    for (const r of results) if (r.status === "rejected") expect(r.reason).toBeInstanceOf(InsufficientStockError);
    expect((await stockOf(p.id)).book).toBe("0.000");
  });
});

describe("Negative Bestände (Entscheidung E5, Vorgabe: erlauben mit Warnung)", () => {
  it("warnt standardmäßig, sperrt auf Wunsch und schützt reservierte/gesperrte Bestände immer", async () => {
    const p = await product();
    await opening(p.id, "2");
    const warn = await createManualPosting(org.ctx(), { idempotencyKey: key(), type: "SALE", productId: p.id, locationId: loc.A, quantity: "3" });
    expect(warn.warnings[0]).toMatchObject({ code: "NEGATIVE_STOCK" });
    expect(warn.posting.warnings).toHaveLength(1);
    expect((await stockOf(p.id)).UNRESTRICTED).toBe("-1.000");
    expect((await listStock(org.ctx(), { filter: "NEGATIVE" })).items.map((i) => i.id)).toEqual([p.id]);

    await updateInventorySettings(org.ctx(), { negativeStockPolicy: "BLOCK", receiptLabelMode: "NONE", auditApprovalThreshold: "500", defaultReceivingLocationId: null });
    await expect(createManualPosting(org.ctx(), { idempotencyKey: key(), type: "SALE", productId: p.id, locationId: loc.A, quantity: "1" })).rejects.toBeInstanceOf(InsufficientStockError);

    await updateInventorySettings(org.ctx(), { negativeStockPolicy: "ALLOW", receiptLabelMode: "NONE", auditApprovalThreshold: "500", defaultReceivingLocationId: null });
    const allow = await createManualPosting(org.ctx(), { idempotencyKey: key(), type: "SALE", productId: p.id, locationId: loc.A, quantity: "1" });
    expect(allow.warnings).toEqual([]);
    // Gesperrter Bestand kann nie negativ werden – unabhängig von der Regel
    await expect(createManualPosting(org.ctx(), { idempotencyKey: key(), type: "WRITE_OFF", productId: p.id, locationId: loc.A, fromBucket: "BLOCKED", quantity: "1", reason: "x" })).rejects.toBeInstanceOf(InsufficientStockError);
  });
});

describe("Gebindeumwandlung und Display-Auflösung", () => {
  it("bucht Ausgangsartikel ab und Zielartikel zu", async () => {
    const display = await product({ name: "Display Schrauben" });
    const a = await product({ name: "Schrauben 4x40" });
    const b = await product({ name: "Schrauben 5x60" });
    await opening(display.id, "2");
    const r = await createManualPosting(org.ctx(), { idempotencyKey: key(), type: "DISPLAY_BREAKDOWN", productId: display.id, locationId: loc.A, quantity: "1", targets: [{ productId: a.id, quantity: "24" }, { productId: b.id, quantity: "12" }] });
    expect(r.posting.lines).toHaveLength(3);
    expect((await stockOf(display.id)).book).toBe("1.000");
    expect((await stockOf(a.id)).book).toBe("24.000");
    expect((await stockOf(b.id)).book).toBe("12.000");
  });
});

describe("Rechte und Mandantentrennung", () => {
  it("prüft Berechtigungen und Organisation", async () => {
    const p = await product();
    await expect(createManualPosting(org.ctx("VERKAUF"), { idempotencyKey: key(), type: "OPENING_BALANCE", productId: p.id, locationId: loc.A, quantity: "1" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createManualPosting(org.ctx("EINKAUF"), { idempotencyKey: key(), type: "OPENING_BALANCE", productId: p.id, locationId: loc.A, quantity: "1" })).rejects.toBeInstanceOf(ForbiddenError);
    const other = await createTestOrg("Fremdmarkt");
    const otherLoc = await db.store.create({ data: { organizationId: other.id, code: "X1", name: "Fremd", warehouses: { create: { code: "W", name: "W", locations: { create: { code: "Z" } } } } }, include: { warehouses: { include: { locations: true } } } });
    const foreignLocation = otherLoc.warehouses[0].locations[0].id;
    await expect(createManualPosting(org.ctx(), { idempotencyKey: key(), type: "OPENING_BALANCE", productId: p.id, locationId: foreignLocation, quantity: "1" })).rejects.toBeInstanceOf(ValidationError);
    await expect(createManualPosting(other.ctx(), { idempotencyKey: key(), type: "OPENING_BALANCE", productId: p.id, locationId: foreignLocation, quantity: "1" })).rejects.toBeInstanceOf(ValidationError);
    await expect(getProductStock(other.ctx(), p.id)).rejects.toThrow(/nicht gefunden/);
  });
});

describe("Reservierungen", () => {
  it("reserviert aus freiem Bestand, gibt aus und löst auf", async () => {
    const p = await product();
    await opening(p.id, "10");
    const k = key();
    const r = await createReservation(org.ctx("VERKAUF"), { idempotencyKey: k, productId: p.id, locationId: loc.A, quantity: "4", reference: "Kunde Meier" });
    expect(r).toMatchObject({ status: "ACTIVE", quantity: "4.000", replayed: false });
    const again = await createReservation(org.ctx("VERKAUF"), { idempotencyKey: k, productId: p.id, locationId: loc.A, quantity: "4", reference: "Kunde Meier" });
    expect(again).toMatchObject({ id: r.id, replayed: true });
    expect(await stockOf(p.id)).toMatchObject({ book: "10.000", UNRESTRICTED: "6.000", RESERVED: "4.000" });

    // Nur aus freiem Bestand – auch wenn negative Bestände erlaubt sind
    await expect(createReservation(org.ctx(), { idempotencyKey: key(), productId: p.id, locationId: loc.A, quantity: "7", reference: "Zu viel" })).rejects.toBeInstanceOf(InsufficientStockError);

    const consumed = await closeReservation(org.ctx("VERKAUF"), r.id, { action: "CONSUME" });
    expect(consumed.status).toBe("CONSUMED");
    expect(await stockOf(p.id)).toMatchObject({ book: "6.000", UNRESTRICTED: "6.000", RESERVED: "0.000" });
    await expect(closeReservation(org.ctx(), r.id, { action: "RELEASE" })).rejects.toBeInstanceOf(ConflictError);

    const r2 = await createReservation(org.ctx(), { idempotencyKey: key(), productId: p.id, locationId: loc.A, quantity: "2", reference: "Kunde Schulz" });
    await closeReservation(org.ctx(), r2.id, { action: "RELEASE", reason: "Kunde hat abgesagt" });
    expect(await stockOf(p.id)).toMatchObject({ book: "6.000", UNRESTRICTED: "6.000", RESERVED: "0.000" });
    await expect(db.stockReservation.update({ where: { id: r2.id }, data: { status: "ACTIVE" } })).rejects.toThrow(/bereits abgeschlossen/);
    await assertLedgerMatchesBalances();
  });

  it("löst abgelaufene Reservierungen automatisch auf", async () => {
    const p = await product();
    await opening(p.id, "10");
    const t0 = new Date("2026-12-08T10:00:00Z");
    const r = await createReservation(org.ctx(), { idempotencyKey: key(), productId: p.id, locationId: loc.A, quantity: "3", reference: "Abholung", expiresAt: "2026-12-09T10:00:00Z" }, { now: t0 });
    expect(await releaseExpiredReservations(new Date("2026-12-09T09:00:00Z"))).toEqual({ released: 0, failed: 0 });
    expect(await releaseExpiredReservations(new Date("2026-12-09T10:00:01Z"))).toEqual({ released: 1, failed: 0 });
    expect(await releaseExpiredReservations(new Date("2026-12-09T10:00:02Z"))).toEqual({ released: 0, failed: 0 });
    expect((await listReservations(org.ctx(), { status: "CLOSED" }))[0]).toMatchObject({ id: r.id, status: "EXPIRED" });
    expect((await stockOf(p.id)).RESERVED).toBe("0.000");
  });
});
