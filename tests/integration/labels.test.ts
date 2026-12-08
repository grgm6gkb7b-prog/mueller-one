import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { createProduct } from "@/modules/products/service";
import { loadPriceLists } from "@/modules/pricing/data";
import { proposePrice } from "@/modules/pricing/service";
import { defaultLayout } from "@/modules/labels/layout";
import { addJobItems, createJob, createTemplate, getJob, getTemplate, jobAction, listJobs, previewTemplatePdf, printJob, removeJobItem, updateTemplate } from "@/modules/labels/service";
import { createTestOrg, productInput, resetDatabase, type TestOrg } from "../support/fixtures";

let org: TestOrg;
let centralId: string;
const T0 = new Date("2026-12-08T10:00:00.000Z");

// 1×1-PNG (gültige Datei) als Logo
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

beforeEach(async () => {
  await resetDatabase();
  org = await createTestOrg();
  centralId = (await loadPriceLists(org.id)).central.id;
});

async function pricedProduct(gross = "7.49", overrides: Record<string, unknown> = {}) {
  const p = await createProduct(org.ctx(), productInput(org, overrides));
  await proposePrice(org.ctx(), p.id, { priceListId: centralId, type: "REGULAR", grossPrice: gross }, { now: T0 });
  return p;
}

describe("Etikettenvorlagen", () => {
  it("versioniert Vorlagen; alte Versionen bleiben unverändert", async () => {
    const t = await createTemplate(org.ctx(), { name: "Regal", layout: defaultLayout("A4_3x8"), logo: PNG });
    expect(t.currentVersion).toBe(1);
    expect(t.logoDataUrl).toMatch(/^data:image\/png;base64,/);
    const layout = { ...t.layout, style: { ...t.layout.style, priceFontSize: 30 } };
    const t2 = await updateTemplate(org.ctx(), t.id, { name: "Regal", layout, logo: "keep", baseVersion: 1, changeNote: "Preis größer" });
    expect(t2.currentVersion).toBe(2);
    expect(t2.logoDataUrl).toBe(t.logoDataUrl);
    expect(t2.versions.map((v) => v.version)).toEqual([2, 1]);
    await expect(updateTemplate(org.ctx(), t.id, { name: "Regal", layout, logo: "keep", baseVersion: 1 })).rejects.toBeInstanceOf(ConflictError);
    const v1 = await db.labelTemplateVersion.findFirstOrThrow({ where: { templateId: t.id, version: 1 } });
    await expect(db.labelTemplateVersion.update({ where: { id: v1.id }, data: { changeNote: "x" } })).rejects.toThrow(/schreibgeschützt/);
  });

  it("prüft Formate und Logos", async () => {
    const tooWide = defaultLayout("A4_3x8");
    tooWide.format.columns = 4;
    const e = await createTemplate(org.ctx(), { name: "Zu breit", layout: tooWide }).catch((x) => x);
    expect(e).toBeInstanceOf(ValidationError);
    expect((e as ValidationError).fieldErrors["layout.format.columns"]).toBeDefined();
    const bad = await createTemplate(org.ctx(), { name: "Logo", layout: defaultLayout(), logo: "data:image/png;base64,AAAA" }).catch((x) => x);
    expect((bad as ValidationError).fieldErrors.logo).toBeDefined();
    await expect(createTemplate(org.ctx("LAGER"), { name: "x", layout: defaultLayout() })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("erzeugt eine PDF-Vorschau", async () => {
    const pdf = await previewTemplatePdf(org.ctx(), { layout: defaultLayout("A6_SIGN"), logo: PNG });
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  });
});

describe("Druckwarteschlange", () => {
  it("Sammeldruck: Auftrag anlegen, PDF drucken, Auszeichnung bestätigen", async () => {
    const t = await createTemplate(org.ctx(), { name: "Regal", layout: defaultLayout("A4_3x8") });
    const a = await pricedProduct("7.49", { contentQuantity: undefined });
    const b = await pricedProduct("12.99");
    const unpriced = await createProduct(org.ctx(), productInput(org));

    const r = await createJob(org.ctx("LAGER"), { templateId: t.id, priceListId: centralId, productIds: [a.id, b.id, unpriced.id], quantity: 2 }, { now: T0 });
    expect(r.added).toBe(2);
    expect(r.skipped).toEqual([unpriced.fields.articleNumber]);

    const job = await getJob(org.ctx("LAGER"), r.id);
    expect(job).toMatchObject({ status: "OPEN", source: "MANUAL", itemCount: 2, labelCount: 4, templateVersion: 1 });
    expect(job.items.map((i) => i.data.grossPrice).sort()).toEqual(["12.99", "7.49"]);

    // Vorlage ändern: bestehender Auftrag druckt weiter mit seiner Version
    await updateTemplate(org.ctx(), t.id, { name: "Regal", layout: defaultLayout("A4_2x5"), logo: "keep", baseVersion: 1 });
    expect((await getJob(org.ctx(), r.id)).layout.format.labelWidthMm).toBe(70);

    await expect(jobAction(org.ctx("LAGER"), r.id, { action: "CONFIRM" })).rejects.toBeInstanceOf(ConflictError);
    const { pdf } = await printJob(org.ctx("LAGER"), r.id, { now: T0 });
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.toString("latin1")).toMatch(/\/Count 1/); // 4 Etiketten passen auf einen Bogen
    expect((await getJob(org.ctx(), r.id)).status).toBe("PRINTED");
    await expect(removeJobItem(org.ctx(), r.id, job.items[0].id)).rejects.toBeInstanceOf(ConflictError);

    const confirmed = await jobAction(org.ctx("LAGER"), r.id, { action: "CONFIRM" });
    expect(confirmed).toMatchObject({ status: "CONFIRMED", confirmedByName: "Test LAGER" });
    // offen bleibt nur der automatische Auftrag aus den Erstpreisen
    expect((await listJobs(org.ctx(), {})).map((j) => j.source)).toEqual(["PRICE_CHANGE"]);
    expect((await listJobs(org.ctx(), { status: "DONE" })).map((j) => j.id)).toEqual([r.id]);
  });

  it("Etiketten einer Warengruppe, Ergänzen und Entfernen", async () => {
    const t = await createTemplate(org.ctx(), { name: "Regal", layout: defaultLayout() });
    const a = await pricedProduct();
    const b = await pricedProduct("9.99", { categoryId: org.categories["1010"] });
    const r = await createJob(org.ctx(), { templateId: t.id, priceListId: centralId, categoryId: org.categories["50"] }, { now: T0 });
    expect(r.added).toBe(1);
    expect((await addJobItems(org.ctx(), r.id, { productIds: [b.id, a.id] }, { now: T0 })).added).toBe(1); // a bereits enthalten
    const job = await getJob(org.ctx(), r.id);
    await removeJobItem(org.ctx(), r.id, job.items[0].id);
    expect((await getJob(org.ctx(), r.id)).itemCount).toBe(1);
  });

  it("Druckaufträge sind mandantengetrennt und nicht löschbar", async () => {
    const t = await createTemplate(org.ctx(), { name: "Regal", layout: defaultLayout() });
    const a = await pricedProduct();
    const r = await createJob(org.ctx(), { templateId: t.id, priceListId: centralId, productIds: [a.id] }, { now: T0 });
    const other = await createTestOrg("Fremd");
    await expect(getJob(other.ctx(), r.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getTemplate(other.ctx(), t.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(db.labelPrintJob.delete({ where: { id: r.id } })).rejects.toThrow(/nicht erlaubt/);
  });
});
