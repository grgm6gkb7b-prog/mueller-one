import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { createProduct } from "@/modules/products/service";
import { loadPriceLists, resolvePrices } from "@/modules/pricing/data";
import { listPricing } from "@/modules/pricing/list";
import { downloadPosBatch, exportPosPrices } from "@/modules/pricing/pos";
import { runPriceScheduler } from "@/modules/pricing/scheduler";
import {
  cancelPrice,
  decideApproval,
  getProductPricing,
  listApprovals,
  previewPrice,
  proposePrice,
  updatePricingParams,
  updatePricingSettings,
} from "@/modules/pricing/service";
import { ensureDefaultTemplate } from "@/modules/labels/service";
import { createTestOrg, productInput, resetDatabase, type TestOrg } from "../support/fixtures";

let org: TestOrg;
let centralId: string;
const T0 = new Date("2026-12-08T10:00:00.000Z");
const at = (iso: string) => new Date(iso);

beforeEach(async () => {
  await resetDatabase();
  org = await createTestOrg();
  centralId = (await loadPriceLists(org.id)).central.id;
});

/** Artikel mit Einstand 4,25 € (Listen-EK je Basiseinheit), 19 % USt */
async function product(overrides: Record<string, unknown> = {}) {
  return createProduct(org.ctx(), productInput(org, overrides));
}

async function setInitialPrice(productId: string, gross: string, now = T0) {
  // Erstpreis ohne Vergleichspreis; bei ausreichender Marge ohne Freigabe
  const r = await proposePrice(org.ctx(), productId, { priceListId: centralId, type: "REGULAR", grossPrice: gross, validFrom: null, validTo: null }, { now });
  expect(r.status).toBe("APPROVED");
  return r;
}

async function effective(productId: string, when: Date) {
  return (await resolvePrices(org.id, [productId], when, { centralId })).get(productId)!.effective?.grossPrice ?? null;
}

function fieldErrors(e: unknown) {
  expect(e).toBeInstanceOf(ValidationError);
  return (e as ValidationError).fieldErrors;
}

describe("Kalkulation", () => {
  it("rechnet Listen-EK, Konditionen und Bezugskosten zum Einstand und schlägt einen Preis vor", async () => {
    const p = await product();
    await updatePricingParams(org.ctx(), p.id, {
      targetMarginPercent: "35",
      minMarginPercent: "10",
      minPriceGross: null,
      contentQuantity: "25",
      contentUnit: "KG",
      conditions: [{ supplierId: org.suppliers.L1, discountPercent: "10", freightCostAmount: "0,30", freightCostPercent: null, backendDiscountPercent: "3" }],
    });
    const d = await getProductPricing(org.ctx(), p.id, { now: T0 });
    expect(d.basis?.cost).toMatchObject({ listPrice: "4.2500", netPurchasePrice: "3.8250", landedCost: "4.1250", netNetCost: "4.0103" });
    // 4,125 / 0,65 = 6,3462 netto → 7,5519 brutto → Endziffer 9 → 7,59
    expect(d.suggestedGross).toBe("7.59");
    expect(d.params).toMatchObject({ targetMarginPercent: "35", contentQuantity: "25", contentUnit: "KG" });
  });

  it("lehnt eine Mindestspanne über der Zielspanne ab und nutzt die optimistische Sperre", async () => {
    const p = await product();
    const e = await updatePricingParams(org.ctx(), p.id, { targetMarginPercent: "20", minMarginPercent: "30", conditions: [] }).catch((x) => x);
    expect(fieldErrors(e).minMarginPercent).toBeDefined();
    await updatePricingParams(org.ctx(), p.id, { targetMarginPercent: "30", conditions: [] }, 0);
    await expect(updatePricingParams(org.ctx(), p.id, { targetMarginPercent: "31", conditions: [] }, 0)).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("Preisänderung und Zeitsteuerung", () => {
  it("aktiviert einen geplanten Preis genau zum definierten Zeitpunkt", async () => {
    const p = await product();
    await setInitialPrice(p.id, "7.49");
    const switchAt = "2026-12-15T06:00:00.000Z";
    const r = await proposePrice(org.ctx(), p.id, { priceListId: centralId, type: "REGULAR", grossPrice: "7.79", validFrom: switchAt, validTo: null }, { now: T0 });
    expect(r.status).toBe("APPROVED");
    expect(r.effectiveFrom).toBe(switchAt);

    expect(await effective(p.id, at("2026-12-15T05:59:59.999Z"))).toBe("7.49");
    expect(await effective(p.id, at(switchAt))).toBe("7.79");

    // Kassenübergabe entsteht erst, wenn der Scheduler den Zeitpunkt erreicht – und genau einmal
    expect(await db.integrationJob.count({ where: { idempotencyKey: `price:${r.priceId}:start` } })).toBe(0);
    expect(await runPriceScheduler({ now: at("2026-12-15T05:59:59.999Z"), organizationId: org.id })).toEqual({ activated: 0, ended: 0 });
    expect(await runPriceScheduler({ now: at("2026-12-15T06:00:00.000Z"), organizationId: org.id })).toEqual({ activated: 1, ended: 0 });
    expect(await runPriceScheduler({ now: at("2026-12-15T06:05:00.000Z"), organizationId: org.id })).toEqual({ activated: 0, ended: 0 });
    const jobs = await db.integrationJob.findMany({ where: { organizationId: org.id, type: "POS_PRICE_UPDATE" }, orderBy: { createdAt: "asc" } });
    expect(jobs).toHaveLength(2); // Erstpreis + Preiswechsel
    expect(jobs[1].payload).toMatchObject({ event: "START", grossPrice: "7.79", articleNumber: p.fields.articleNumber, taxKey: "1" });
  });

  it("Aktionspreis gilt befristet und die Kasse erhält Beginn und Ende", async () => {
    const p = await product();
    await setInitialPrice(p.id, "7.49");
    const r = await proposePrice(
      org.ctx(),
      p.id,
      { priceListId: centralId, type: "PROMOTION", grossPrice: "6.99", validFrom: "2026-12-10T00:00:00+01:00", validTo: "2026-12-17T00:00:00+01:00", reason: "Wochenangebot" },
      { now: T0 },
    );
    expect(r.status).toBe("APPROVED"); // Aktion: keine Änderungsschwelle, Marge ausreichend
    expect(await effective(p.id, at("2026-12-12T12:00:00Z"))).toBe("6.99");
    expect(await effective(p.id, at("2026-12-16T23:00:00Z"))).toBe("7.49");

    expect((await runPriceScheduler({ now: at("2026-12-12T00:00:00Z"), organizationId: org.id })).activated).toBe(1);
    expect((await runPriceScheduler({ now: at("2026-12-17T00:00:00Z"), organizationId: org.id })).ended).toBe(1);
    const end = await db.integrationJob.findFirstOrThrow({ where: { idempotencyKey: `price:${r.priceId}:end` } });
    expect(end.payload).toMatchObject({ event: "END", grossPrice: "7.49", isPromotion: false });
  });

  it("parallele Zeitsteuerung und Kassenexporte übergeben jede Änderung genau einmal", async () => {
    const p = await product();
    await setInitialPrice(p.id, "7.49");
    await proposePrice(org.ctx(), p.id, { priceListId: centralId, type: "REGULAR", grossPrice: "7.79", validFrom: "2026-12-15T07:00:00+01:00", validTo: null }, { now: T0 });
    const now = at("2026-12-15T06:00:00.000Z");
    const runs = await Promise.all([1, 2, 3].map(() => runPriceScheduler({ now, organizationId: org.id })));
    expect(runs.reduce((s, r) => s + r.activated, 0)).toBe(1);

    const results = await Promise.allSettled([1, 2, 3].map(() => exportPosPrices(org.ctx(), { now })));
    const ok = results.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof exportPosPrices>>> => r.status === "fulfilled");
    expect(ok.reduce((s, r) => s + r.value.count, 0)).toBe(2); // Erstpreis + Preiswechsel, je genau einmal
    for (const r of results) if (r.status === "rejected") expect(r.reason).toBeInstanceOf(ConflictError);
    const csv = ok[0].value.csv;
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain("7,79");
    await expect(exportPosPrices(org.ctx(), { now })).rejects.toBeInstanceOf(ConflictError);
    expect(await downloadPosBatch(org.ctx(), ok[0].value.batchId)).toBe(csv);
  });

  it("verhindert rückwirkende Preise, Aktionen ohne Ende und unveränderte Preise", async () => {
    const p = await product();
    await setInitialPrice(p.id, "7.49");
    const base = { priceListId: centralId, type: "REGULAR", grossPrice: "7.59", validTo: null };
    expect(fieldErrors(await proposePrice(org.ctx(), p.id, { ...base, validFrom: "2026-12-01T00:00:00Z" }, { now: T0 }).catch((x) => x)).validFrom).toBeDefined();
    expect(fieldErrors(await proposePrice(org.ctx(), p.id, { ...base, type: "PROMOTION", validFrom: null }, { now: T0 }).catch((x) => x)).validTo).toBeDefined();
    expect(fieldErrors(await proposePrice(org.ctx(), p.id, { ...base, grossPrice: "7,49", validFrom: null }, { now: T0 }).catch((x) => x)).grossPrice?.[0]).toMatch(/entspricht/);
    expect(fieldErrors(await proposePrice(org.ctx(), p.id, { ...base, grossPrice: "7.499", validFrom: null }, { now: T0 }).catch((x) => x)).grossPrice).toBeDefined();
  });

  it("verlangt einen Steuerschlüssel", async () => {
    const p = await product({ taxCodeId: null });
    const e = await proposePrice(org.ctx(), p.id, { priceListId: centralId, type: "REGULAR", grossPrice: "7.49" }, { now: T0 }).catch((x) => x);
    expect(fieldErrors(e)._form?.[0]).toMatch(/Steuerschlüssel/);
  });

  it("Preisdaten in der Historie sind unveränderlich und nicht löschbar (Datenbank-Trigger)", async () => {
    const p = await product();
    const r = await setInitialPrice(p.id, "7.49");
    await expect(db.price.update({ where: { id: r.priceId }, data: { grossPrice: "1.00" } })).rejects.toThrow(/unveränderlich/);
    await expect(db.price.delete({ where: { id: r.priceId } })).rejects.toThrow(/nicht gelöscht/);
    await expect(db.price.update({ where: { id: r.priceId }, data: { status: "PENDING_APPROVAL" } })).rejects.toThrow(/Statuswechsel/);
  });

  it("zieht einen geplanten Preis zurück, aber keinen bereits wirksamen", async () => {
    const p = await product();
    const first = await setInitialPrice(p.id, "7.49");
    const r = await proposePrice(org.ctx(), p.id, { priceListId: centralId, type: "REGULAR", grossPrice: "7.79", validFrom: "2026-12-20T00:00:00Z" }, { now: T0 });
    await cancelPrice(org.ctx(), r.priceId, { now: T0 });
    expect(await effective(p.id, at("2026-12-21T00:00:00Z"))).toBe("7.49");
    await expect(cancelPrice(org.ctx(), first.priceId, { now: T0 })).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("Warnungen und Vier-Augen-Prinzip", () => {
  it("negative Marge benötigt Freigabe durch eine zweite Person", async () => {
    const p = await product();
    await setInitialPrice(p.id, "7.49");
    const preview = await previewPrice(org.ctx("EINKAUF"), p.id, { priceListId: centralId, type: "REGULAR", grossPrice: "4.49" }, { now: T0 });
    expect(preview.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["NEGATIVE_MARGIN", "LARGE_CHANGE"]));

    const r = await proposePrice(org.ctx("EINKAUF"), p.id, { priceListId: centralId, type: "REGULAR", grossPrice: "4.49", reason: "Abverkauf" }, { now: T0 });
    expect(r.status).toBe("PENDING_APPROVAL");
    expect(await effective(p.id, at("2026-12-09T00:00:00Z"))).toBe("7.49"); // noch nicht gültig

    const [approval] = await listApprovals(org.ctx("MARKTLEITUNG"), {}, { now: T0 });
    expect(approval.reasons.map((x) => x.code)).toEqual(expect.arrayContaining(["NEGATIVE_MARGIN", "LARGE_CHANGE"]));
    expect(approval.canDecide).toBe(true);

    // Einkauf darf nicht freigeben (Recht fehlt), Antragsteller nicht selbst (Vier-Augen)
    await expect(decideApproval(org.ctx("EINKAUF"), approval.id, { decision: "APPROVE" })).rejects.toBeInstanceOf(ForbiddenError);
    const sameUser = { ...org.ctx("MARKTLEITUNG"), userId: "user-einkauf" };
    await expect(decideApproval(sameUser, approval.id, { decision: "APPROVE" })).rejects.toThrow(/Vier-Augen/);

    const approvedAt = at("2026-12-08T12:00:00Z");
    await decideApproval(org.ctx("MARKTLEITUNG"), approval.id, { decision: "APPROVE", comment: "ok" }, { now: approvedAt });
    // Wirksam ab Freigabe – nicht rückwirkend ab Antrag
    expect(await effective(p.id, at("2026-12-08T11:59:59Z"))).toBe("7.49");
    expect(await effective(p.id, approvedAt)).toBe("4.49");
    await expect(decideApproval(org.ctx("MARKTLEITUNG"), approval.id, { decision: "REJECT", comment: "x" })).rejects.toBeInstanceOf(ConflictError);
  });

  it("fehlender Einkaufspreis führt zu Freigabepflicht, Ablehnung braucht Begründung", async () => {
    const p = await product({ suppliers: [] });
    const r = await proposePrice(org.ctx(), p.id, { priceListId: centralId, type: "REGULAR", grossPrice: "9.99" }, { now: T0 });
    expect(r.status).toBe("PENDING_APPROVAL");
    expect(r.evaluation.issues.map((i) => i.code)).toEqual(["NO_COST"]);
    const [a] = await listApprovals(org.ctx("MARKTLEITUNG"));
    expect(fieldErrors(await decideApproval(org.ctx("MARKTLEITUNG"), a.id, { decision: "REJECT" }).catch((x) => x)).comment).toBeDefined();
    await decideApproval(org.ctx("MARKTLEITUNG"), a.id, { decision: "REJECT", comment: "EK fehlt" });
    expect(await effective(p.id, at("2027-01-01T00:00:00Z"))).toBeNull();
    const d = await getProductPricing(org.ctx(), p.id);
    expect(d.history[0]).toMatchObject({ status: "REJECTED", approval: { status: "REJECTED", comment: "EK fehlt" } });
  });

  it("die Datenbank erzwingt Antragsteller ≠ Entscheider", async () => {
    const p = await product({ suppliers: [] });
    await proposePrice(org.ctx(), p.id, { priceListId: centralId, type: "REGULAR", grossPrice: "9.99" }, { now: T0 });
    const a = await db.approvalRequest.findFirstOrThrow({ where: { organizationId: org.id } });
    await expect(
      db.approvalRequest.update({ where: { id: a.id }, data: { status: "APPROVED", decidedById: a.requestedById, decidedByName: "x", decidedAt: new Date() } }),
    ).rejects.toThrow(/four_eyes/);
  });

  it("Freigabeschwelle ist einstellbar", async () => {
    const p = await product();
    await setInitialPrice(p.id, "7.49");
    await updatePricingSettings(org.ctx(), { approvalThresholdPercent: "50", approvalAlways: false, defaultTargetMarginPercent: "30", defaultMinMarginPercent: "5", roundingRule: "CENT", autoLabelJobs: true, defaultLabelTemplateId: null });
    const r = await proposePrice(org.ctx(), p.id, { priceListId: centralId, type: "REGULAR", grossPrice: "9.49" }, { now: T0 }); // +26,7 %
    expect(r.status).toBe("APPROVED");
    await expect(updatePricingSettings(org.ctx("EINKAUF"), {})).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("Lokale Preise", () => {
  it("lokaler Marktpreis übersteuert den zentralen Preis nur für diesen Markt", async () => {
    const store = await db.store.create({ data: { organizationId: org.id, code: "M02", name: "Filiale Nord" } });
    const { ensurePricingSetup } = await import("@/modules/pricing/data");
    await ensurePricingSetup(org.id);
    const { lists } = await loadPriceLists(org.id);
    const local = lists.find((l) => l.storeId === store.id)!;
    const p = await product();
    await setInitialPrice(p.id, "7.49");
    const r = await proposePrice(org.ctx(), p.id, { priceListId: local.id, type: "REGULAR", grossPrice: "7.29" }, { now: T0 });
    expect(r.status).toBe("APPROVED");
    const when = at("2026-12-09T00:00:00Z");
    expect((await resolvePrices(org.id, [p.id], when, { centralId, storeListId: local.id })).get(p.id)!.effective?.grossPrice).toBe("7.29");
    expect(await effective(p.id, when)).toBe("7.49");
  });
});

describe("Preisübersicht und Prüfliste", () => {
  it("filtert negative Marge, fehlenden EK und fehlenden Preis – SQL stimmt mit TS-Kalkulation überein", async () => {
    const ok = await product({ name: "Mit Marge" });
    await updatePricingParams(org.ctx(), ok.id, { conditions: [{ supplierId: org.suppliers.L1, discountPercent: "7,5", freightCostAmount: "0.1234", freightCostPercent: "2", backendDiscountPercent: null }] });
    await setInitialPrice(ok.id, "7.49");
    const neg = await product({ name: "Negativ" });
    const negPrice = await proposePrice(org.ctx(), neg.id, { priceListId: centralId, type: "REGULAR", grossPrice: "3.99" }, { now: T0 });
    await decideApproval(org.ctx("MARKTLEITUNG"), (await listApprovals(org.ctx()))[0].id, { decision: "APPROVE" }, { now: T0 });
    expect(negPrice.status).toBe("PENDING_APPROVAL");
    await product({ name: "Ohne Preis" });
    const noCost = await product({ name: "Ohne EK", suppliers: [] });

    const now = at("2026-12-09T00:00:00Z");
    const all = await listPricing(org.ctx(), {}, { now });
    expect(all.total).toBe(4);
    expect(all.counts).toMatchObject({ NO_PRICE: 2, NO_COST: 1, NEGATIVE_MARGIN: 1 });

    const detail = await getProductPricing(org.ctx(), ok.id, { now });
    const row = all.items.find((i) => i.id === ok.id)!;
    expect(row.landedCost).toBe(detail.basis!.cost!.landedCost.replace(/0+$/, "").replace(/\.$/, ""));
    expect(row.marginPercent).toBe(detail.currentEvaluation!.marginPercent!.replace(/0+$/, "").replace(/\.$/, ""));

    expect((await listPricing(org.ctx(), { filter: "NEGATIVE_MARGIN" }, { now })).items.map((i) => i.name)).toEqual(["Negativ"]);
    expect((await listPricing(org.ctx(), { filter: "NO_COST" }, { now })).items.map((i) => i.id)).toEqual([noCost.id]);
    expect((await listPricing(org.ctx(), { q: "Marge" }, { now })).items).toHaveLength(1);
  });

  it("ohne Recht kein Zugriff, fremde Mandanten liefern „nicht gefunden“", async () => {
    const other = await createTestOrg("Fremdmarkt");
    const p = await product();
    await expect(getProductPricing(other.ctx(), p.id)).rejects.toBeInstanceOf(NotFoundError);
    const noRights = { ...org.ctx(), permissions: new Set<never>() };
    await expect(listPricing(noRights, {})).rejects.toBeInstanceOf(ForbiddenError);
    await expect(proposePrice(org.ctx("LAGER"), p.id, { priceListId: centralId, type: "REGULAR", grossPrice: "1" })).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("Automatische Druckaufträge", () => {
  it("legt bei Preisänderungen Etiketten für den Stichtag an und sammelt sie in einem Auftrag", async () => {
    await ensureDefaultTemplate(org.id, { userId: "system", userName: "System" });
    const a = await product();
    const b = await product();
    await setInitialPrice(a.id, "7.49");
    await setInitialPrice(b.id, "7.49");
    const due = "2026-12-15T06:00:00.000Z";
    await proposePrice(org.ctx(), a.id, { priceListId: centralId, type: "REGULAR", grossPrice: "7.69", validFrom: due }, { now: T0 });
    const rb = await proposePrice(org.ctx(), b.id, { priceListId: centralId, type: "REGULAR", grossPrice: "7.89", validFrom: due }, { now: T0 });
    expect(rb.labelsQueued).toBe(1);

    const jobs = await db.labelPrintJob.findMany({ where: { organizationId: org.id, source: "PRICE_CHANGE" }, include: { items: true }, orderBy: { dueDate: "asc" } });
    expect(jobs).toHaveLength(2); // heute (Erstpreise) + 15.12.
    expect(jobs[1].dueDate?.toISOString().slice(0, 10)).toBe("2026-12-15");
    expect(jobs[1].items.map((i) => (i.data as { grossPrice: string }).grossPrice).sort()).toEqual(["7.69", "7.89"]);

    // Zurückgezogener Preis verschwindet aus dem offenen Auftrag
    await cancelPrice(org.ctx(), rb.priceId, { now: T0 });
    expect(await db.labelPrintJobItem.count({ where: { jobId: jobs[1].id } })).toBe(1);
  });

  it("Aktion erzeugt Etiketten zum Beginn und zur Rückkehr auf den Normalpreis", async () => {
    await ensureDefaultTemplate(org.id, { userId: "system", userName: "System" });
    const p = await product();
    await setInitialPrice(p.id, "7.49");
    const r = await proposePrice(org.ctx(), p.id, { priceListId: centralId, type: "PROMOTION", grossPrice: "6.99", validFrom: "2026-12-10T00:00:00+01:00", validTo: "2026-12-17T00:00:00+01:00" }, { now: T0 });
    expect(r.labelsQueued).toBe(2);
    const items = await db.labelPrintJobItem.findMany({ where: { priceId: r.priceId }, include: { job: true }, orderBy: { purpose: "desc" } });
    expect(items.map((i) => [i.purpose, (i.data as { grossPrice: string; isPromotion: boolean }).grossPrice, i.job.dueDate?.toISOString().slice(0, 10)])).toEqual([
      ["START", "6.99", "2026-12-10"],
      ["END", "7.49", "2026-12-17"],
    ]);
  });
});
