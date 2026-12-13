import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { createProduct } from "@/modules/products/service";
import { createManualPosting } from "@/modules/inventory/service";
import { ensurePricingSetup, loadPriceLists } from "@/modules/pricing/data";
import { addToReceipt, completeReceipt, createRegister, openShift } from "@/modules/pos/service";
import { berlinStart, biDetail, biOverview } from "@/modules/bi/service";
import { createTestLocations, createTestOrg, key, productInput, resetDatabase, type TestLocations, type TestOrg } from "../support/fixtures";

let org: TestOrg;
let loc: TestLocations;
const RANGE = { from: "2026-12-01", to: "2026-12-14" };

beforeEach(async () => {
  await resetDatabase();
  org = await createTestOrg();
  loc = await createTestLocations(org);
  await ensurePricingSetup(org.id);
});

async function product(gross: string, overrides: Record<string, unknown> = {}) {
  const p = await createProduct(org.ctx(), productInput(org, { defaultLocation: "A-01", minStock: "5", ...overrides }));
  const { central } = await loadPriceLists(org.id);
  await db.price.create({ data: { organizationId: org.id, priceListId: central.id, productId: p.id, type: "REGULAR", status: "APPROVED", grossPrice: gross, netPrice: (Number(gross) / 1.19).toFixed(4), taxRatePercent: "19", validFrom: new Date("2026-01-01T00:00:00Z"), effectiveFrom: new Date("2026-01-01T00:00:00Z"), createdById: "seed", createdByName: "Test" } });
  await createManualPosting(org.ctx(), { type: "OPENING_BALANCE", idempotencyKey: key("ob"), productId: p.id, locationId: loc.A, quantity: "20" });
  return p;
}

async function sell(registerId: string, lines: [string, string][], at: Date) {
  let view = null as Awaited<ReturnType<typeof addToReceipt>> | null;
  for (const [code, quantity] of lines) view = await addToReceipt(org.ctx("VERKAUF"), registerId, { code, quantity }, { now: at });
  await completeReceipt(org.ctx("VERKAUF"), view!.id, { payments: [{ method: "CASH", amount: view!.total }] }, { now: at });
  return view!;
}

async function scenario() {
  const tool = await product("11.90", { categoryId: org.categories["1010"] });
  const cement = await product("5.95");
  const register = await createRegister(org.ctx("MARKTLEITUNG"), { storeId: loc.storeId, code: "k1", name: "Kasse 1", locationId: loc.A });
  await openShift(org.ctx("VERKAUF"), register.id, { openingFloat: "100" }, { now: new Date("2026-11-20T08:00:00Z") });
  // Vorperiode (17.11.–30.11.): ein Bon
  await sell(register.id, [[cement.fields.articleNumber, "2"]], new Date("2026-11-20T09:00:00Z"));
  // Zeitraum: zwei Bons
  await sell(register.id, [[tool.fields.articleNumber, "1"], [cement.fields.articleNumber, "2"]], new Date("2026-12-03T09:00:00Z"));
  await sell(register.id, [[cement.fields.articleNumber, "4"]], new Date("2026-12-10T09:00:00Z"));
  return { tool, cement };
}

const card = (o: Awaited<ReturnType<typeof biOverview>>, k: string) => o.kpis.find((c) => c.key === k)!;

describe("Kennzahlen (BI)", () => {
  it("rechnet Umsatz, Bons und Rohertrag aus den Kassenbons und vergleicht mit der Vorperiode", async () => {
    await scenario();
    const o = await biOverview(org.ctx("MARKTLEITUNG"), RANGE);
    expect(o.previous).toMatchObject({ from: "2026-11-17", to: "2026-11-30" });
    expect(card(o, "sales-gross")).toMatchObject({ value: "47.6", previous: "11.9" });
    expect(card(o, "receipts")).toMatchObject({ value: "2", previous: "1" });
    expect(card(o, "basket").value).toBe("23.8");
    // Netto je Position: 10,00 + 10,00 + 20,00 = 40,00; Einstand 4,25 × 7 Stück
    expect(card(o, "sales-net").value).toBe("40");
    expect(card(o, "gross-profit").value).toBe(String(40 - 7 * 4.25));
    // Bestand: 20 + 20 − 9 verkauft = 31 Stück zu 4,25 €
    expect(card(o, "stock-value").value).toBe(String(31 * 4.25));
  });

  it("Drill-down: Aufschlüsselungen und Belege ergeben den Gesamtwert", async () => {
    await scenario();
    const d = await biDetail(org.ctx("EINKAUF"), "sales-gross", RANGE);
    const total = Number(d.card.value);
    const sum = (rows: { value: string | null }[]) => rows.reduce((s, r) => s + Number(r.value), 0);
    expect(sum(d.byCategory!)).toBeCloseTo(total, 6);
    expect(sum(d.byStore)).toBeCloseTo(total, 6);
    expect(sum(d.byItem)).toBeCloseTo(total, 6);
    expect(sum(d.records)).toBeCloseTo(total, 6);
    expect(d.recordCount).toBe(2);
    expect(d.records[0].href).toMatch(/^\/pos\/receipts\//);
    expect(d.trend!.by).toBe("week");
    expect(sum(d.trend!.points)).toBeCloseTo(total, 6);
    expect(d.sources.length).toBeGreaterThan(0);
  });

  it("filtert nach Hauptwarengruppe und Markt", async () => {
    await scenario();
    const tools = await biOverview(org.ctx(), { ...RANGE, categoryId: org.categories["10"] });
    expect(card(tools, "sales-gross").value).toBe("11.9");
    expect(card(tools, "receipts").value).toBe("1");
    expect(card(tools, "stock-value").value).toBe(String(19 * 4.25));
    // Kennzahlen ohne Warengruppenbezug (z. B. Bestellvolumen) bleiben ungefiltert
    expect(tools.kpis.find((k) => k.key === "purchase-volume")).toBeDefined();
    const other = await db.store.create({ data: { organizationId: org.id, code: "M02", name: "Zweitmarkt" } });
    const empty = await biOverview(org.ctx(), { ...RANGE, storeId: other.id });
    expect(card(empty, "sales-gross").value).toBe("0");
    expect(card(empty, "stock-value").value).toBe("0");
    await expect(biOverview(org.ctx(), { ...RANGE, categoryId: org.categories["1010"] })).rejects.toBeInstanceOf(ValidationError);
    const foreign = await createTestOrg("Fremd");
    await expect(biOverview(org.ctx(), { ...RANGE, storeId: (await createTestLocations(foreign)).storeId })).rejects.toBeInstanceOf(ValidationError);
  });

  it("Mindestbestand zählt Artikel mit freiem Bestand unter dem Minimum", async () => {
    await scenario();
    await createProduct(org.ctx(), productInput(org, { defaultLocation: "A-01", minStock: "3" }));
    const o = await biOverview(org.ctx(), RANGE);
    expect(card(o, "below-min").value).toBe("1");
  });

  it("prüft Recht, Kennzahl und Zeitraum", async () => {
    await expect(biOverview(org.ctx("LAGER"), RANGE)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(biOverview(org.ctx("VERKAUF"), RANGE)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(biDetail(org.ctx(), "gibt-es-nicht", RANGE)).rejects.toBeInstanceOf(NotFoundError);
    await expect(biOverview(org.ctx(), { from: "2026-12-10", to: "2026-12-01" })).rejects.toBeInstanceOf(ValidationError);
  });

  it("Tagesgrenzen in Berliner Ortszeit (Sommer- und Winterzeit)", () => {
    expect(berlinStart("2026-12-01").toISOString()).toBe("2026-11-30T23:00:00.000Z");
    expect(berlinStart("2026-07-01").toISOString()).toBe("2026-06-30T22:00:00.000Z");
    expect(berlinStart("2026-03-29").toISOString()).toBe("2026-03-28T23:00:00.000Z");
  });
});
