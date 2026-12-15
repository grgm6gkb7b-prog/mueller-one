import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { createProduct, getProduct, getProductHistory, listProducts, updateProduct } from "@/modules/products/service";
import { createTestOrg, productInput, resetDatabase, testGtin, type TestOrg } from "../support/fixtures";

let org: TestOrg;

beforeEach(async () => {
  await resetDatabase();
  org = await createTestOrg();
});

function fieldErrors(e: unknown) {
  expect(e).toBeInstanceOf(ValidationError);
  return (e as ValidationError).fieldErrors;
}

describe("Artikel anlegen", () => {
  it("speichert Stammdaten, Barcodes, Umrechnung, Lieferant, Qualitäts-Score und Historie", async () => {
    const input = productInput(org, { additionalBarcodes: ["INT-4711"] });
    const p = await createProduct(org.ctx(), input);

    expect(p.version).toBe(1);
    expect(p.fields.articleNumber).toBe(input.articleNumber);
    expect(p.fields.gtin).toBe(input.gtin);
    expect(p.fields.additionalBarcodes).toEqual(["INT-4711"]);
    expect(p.fields.purchaseUnitFactor).toBe("40");
    expect(p.fields.suppliers).toEqual([
      { supplierId: org.suppliers.L1, supplierArticleNumber: "Z-25", isPreferred: true, listPurchasePrice: "4.25", minOrderQuantity: null, leadTimeDays: 3 },
    ]);
    expect(p.qualityScore).toBe(100);

    const barcodes = await db.productBarcode.findMany({ where: { productId: p.id } });
    expect(barcodes.find((b) => b.isPrimary)?.type).toBe("INTERNAL"); // Präfix 29 = Instore-Bereich
    expect(barcodes.find((b) => !b.isPrimary)?.type).toBe("OTHER");

    const history = await getProductHistory(org.ctx(), p.id);
    expect(history).toHaveLength(1);
    expect(history[0].action).toBe("CREATE");
    expect(history[0].userName).toBe("Test ADMIN");
  });

  it("verwendet eine interne UUID als Primärschlüssel", async () => {
    const p = await createProduct(org.ctx(), productInput(org));
    expect(p.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/);
  });

  it("lehnt doppelte Artikelnummern ab", async () => {
    await createProduct(org.ctx(), productInput(org, { articleNumber: "100001" }));
    const e = await createProduct(org.ctx(), productInput(org, { articleNumber: "100001" })).catch((x) => x);
    expect(fieldErrors(e).articleNumber?.[0]).toMatch(/bereits vergeben/);
  });

  it("vergibt bei leerer Artikelnummer automatisch die nächste freie Nummer (E4)", async () => {
    const first = await createProduct(org.ctx(), productInput(org, { articleNumber: "" }));
    expect(first.fields.articleNumber).toBe("100000");
    const second = await createProduct(org.ctx(), productInput(org, { articleNumber: undefined }));
    expect(second.fields.articleNumber).toBe("100001");
  });

  it("setzt den Nummernkreis hinter vorhandene Nummern und überspringt belegte", async () => {
    await createProduct(org.ctx(), productInput(org, { articleNumber: "245000" }));
    await createProduct(org.ctx(), productInput(org, { articleNumber: "INT-9999999" }));
    const auto = await createProduct(org.ctx(), productInput(org, { articleNumber: "  " }));
    expect(auto.fields.articleNumber).toBe("245001");
    await createProduct(org.ctx(), productInput(org, { articleNumber: "245002" }));
    const next = await createProduct(org.ctx(), productInput(org, { articleNumber: "" }));
    expect(next.fields.articleNumber).toBe("245003");
  });

  it("lehnt einen Barcode ab, der bereits einem anderen Artikel gehört", async () => {
    const gtin = testGtin();
    await createProduct(org.ctx(), productInput(org, { gtin }));
    const e = await createProduct(org.ctx(), productInput(org, { gtin: null, additionalBarcodes: [gtin] })).catch((x) => x);
    expect(fieldErrors(e).additionalBarcodes?.[0]).toMatch(/bereits Artikel/);
  });

  it("lehnt ungültige GTIN und fremde Referenzen ab", async () => {
    const other = await createTestOrg("Fremder Markt");
    const e = await createProduct(org.ctx(), productInput(org, { gtin: "4006381333932", categoryId: other.categories["10"] })).catch((x) => x);
    const errs = fieldErrors(e);
    expect(errs.gtin).toBeDefined();
    // Validierung bricht vor der Referenzprüfung ab, daher getrennt prüfen:
    const e2 = await createProduct(org.ctx(), productInput(org, { categoryId: other.categories["10"] })).catch((x) => x);
    expect(fieldErrors(e2).categoryId?.[0]).toMatch(/existiert nicht/);
  });

  it("erlaubt nur Anfangsstatus In Anlage oder Aktiv", async () => {
    const e = await createProduct(org.ctx(), productInput(org, { status: "DELISTED" })).catch((x) => x);
    expect(e).toBeInstanceOf(ValidationError);
  });

  it("verweigert das Anlegen ohne Berechtigung", async () => {
    await expect(createProduct(org.ctx("LAGER"), productInput(org))).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.product.count()).toBe(0);
  });
});

describe("Artikel bearbeiten", () => {
  it("protokolliert nur tatsächlich geänderte Felder mit Vorher/Nachher", async () => {
    const p = await createProduct(org.ctx(), productInput(org));
    const updated = await updateProduct(org.ctx(), p.id, { ...p.fields, name: "Zement CEM II 32,5 R, 25 kg", minStock: "50", version: p.version });
    expect(updated.version).toBe(2);
    const [latest] = await getProductHistory(org.ctx(), p.id);
    expect(latest.action).toBe("UPDATE");
    expect(latest.changes).toEqual({
      name: { old: "Zement CEM II 25 kg", new: "Zement CEM II 32,5 R, 25 kg" },
      minStock: { old: "40", new: "50" },
    });
  });

  it("legt bei unveränderten Daten keine Version und keinen Historieneintrag an", async () => {
    const p = await createProduct(org.ctx(), productInput(org));
    const same = await updateProduct(org.ctx(), p.id, { ...p.fields, version: p.version });
    expect(same.version).toBe(1);
    expect(await getProductHistory(org.ctx(), p.id)).toHaveLength(1);
  });

  it("verhindert das Überschreiben fremder Änderungen (optimistische Sperre)", async () => {
    const p = await createProduct(org.ctx(), productInput(org));
    await updateProduct(org.ctx(), p.id, { ...p.fields, brand: "Neu A", version: 1 });
    await expect(updateProduct(org.ctx(), p.id, { ...p.fields, brand: "Neu B", version: 1 })).rejects.toBeInstanceOf(ConflictError);
    expect((await getProduct(org.ctx(), p.id)).fields.brand).toBe("Neu A");
  });

  it("lässt bei gleichzeitigen Änderungen genau eine gewinnen", async () => {
    const p = await createProduct(org.ctx(), productInput(org));
    const results = await Promise.allSettled(
      ["A", "B", "C", "D"].map((b) => updateProduct(org.ctx(), p.id, { ...p.fields, brand: `Marke ${b}`, version: 1 })),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected").every((r) => (r as PromiseRejectedResult).reason instanceof ConflictError)).toBe(true);
    const final = await getProduct(org.ctx(), p.id);
    expect(final.version).toBe(2);
    expect(await getProductHistory(org.ctx(), p.id)).toHaveLength(2);
  });

  it("erfordert für Statuswechsel eine eigene Berechtigung", async () => {
    const p = await createProduct(org.ctx(), productInput(org));
    await expect(updateProduct(org.ctx("EINKAUF"), p.id, { ...p.fields, status: "BLOCKED", version: 1 })).rejects.toBeInstanceOf(ForbiddenError);
    const ok = await updateProduct(org.ctx("EINKAUF"), p.id, { ...p.fields, minStock: "45", version: 1 });
    expect(ok.fields.minStock).toBe("45");
    const listed = await updateProduct(org.ctx("MARKTLEITUNG"), p.id, { ...ok.fields, status: "DELISTED", version: ok.version });
    expect(listed.fields.status).toBe("DELISTED");
    expect((await getProductHistory(org.ctx(), p.id))[0].action).toBe("STATUS_CHANGE");
  });

  it("deaktiviert entfernte Lieferantenzuordnungen statt sie zu löschen", async () => {
    const p = await createProduct(org.ctx(), productInput(org));
    const u = await updateProduct(org.ctx(), p.id, { ...p.fields, suppliers: [], version: 1 });
    expect(u.fields.suppliers).toEqual([]);
    const rows = await db.supplierProduct.findMany({ where: { productId: p.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].isActive).toBe(false);
    expect(u.qualityIssues.map((i) => i.code)).toContain("MISSING_SUPPLIER");
  });

  it("erlaubt das Umhängen eines Barcodes nur nach Entfernen beim alten Artikel", async () => {
    const gtin = testGtin();
    const a = await createProduct(org.ctx(), productInput(org, { gtin }));
    const b = await createProduct(org.ctx(), productInput(org));
    await expect(updateProduct(org.ctx(), b.id, { ...b.fields, additionalBarcodes: [gtin], version: 1 })).rejects.toBeInstanceOf(ValidationError);
    await updateProduct(org.ctx(), a.id, { ...a.fields, gtin: null, version: 1 });
    const moved = await updateProduct(org.ctx(), b.id, { ...b.fields, additionalBarcodes: [gtin], version: 1 });
    expect(moved.fields.additionalBarcodes).toEqual([gtin]);
  });
});

describe("Mandantentrennung", () => {
  it("verhindert Lesen und Ändern von Artikeln anderer Organisationen", async () => {
    const other = await createTestOrg("Anderer Markt");
    const p = await createProduct(org.ctx(), productInput(org, { name: "Geheimer Artikel" }));
    await expect(getProduct(other.ctx(), p.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(updateProduct(other.ctx(), p.id, { ...p.fields, version: 1 })).rejects.toBeTruthy();
    const list = await listProducts(other.ctx(), { q: "Geheimer" });
    expect(list.total).toBe(0);
    await expect(getProductHistory(other.ctx(), p.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("erlaubt dieselbe Artikelnummer und denselben Barcode in verschiedenen Organisationen", async () => {
    const other = await createTestOrg("Anderer Markt");
    const gtin = testGtin();
    await createProduct(org.ctx(), productInput(org, { articleNumber: "100001", gtin }));
    await expect(createProduct(other.ctx(), productInput(other, { articleNumber: "100001", gtin }))).resolves.toBeTruthy();
  });
});

describe("Artikelsuche", () => {
  beforeEach(async () => {
    await createProduct(org.ctx(), productInput(org, { articleNumber: "100001", name: "Akku-Bohrschrauber 18 V", brand: "ProFix", categoryId: org.categories["1010"], gtin: "4006381333931" }));
    await createProduct(org.ctx(), productInput(org, { articleNumber: "500001", name: "Zement CEM II 25 kg", brand: "BauStark", suppliers: [{ supplierId: org.suppliers.L2, supplierArticleNumber: "LIEF-777", isPreferred: true, listPurchasePrice: "4.10", minOrderQuantity: null, leadTimeDays: 2 }] }));
    for (let i = 0; i < 30; i++) {
      await createProduct(org.ctx(), productInput(org, { articleNumber: `9${String(i).padStart(5, "0")}`, name: `Schraube ${i}`, status: i % 2 ? "ACTIVE" : "DRAFT" }));
    }
  });

  it("findet Teilbegriffe ohne Beachtung der Groß-/Kleinschreibung", async () => {
    const r = await listProducts(org.ctx(), { q: "bohrSCHRAUBER" });
    expect(r.items.map((i) => i.articleNumber)).toEqual(["100001"]);
  });

  it("liefert beim Scannen eines Barcodes einen exakten Treffer", async () => {
    const r = await listProducts(org.ctx(), { q: "4006381333931" });
    expect(r.total).toBe(1);
    expect(r.exactMatchId).toBe(r.items[0].id);
  });

  it("findet über die Lieferantenartikelnummer", async () => {
    const r = await listProducts(org.ctx(), { q: "LIEF-777" });
    expect(r.items.map((i) => i.articleNumber)).toEqual(["500001"]);
  });

  it("filtert nach Warengruppe inklusive Unterwarengruppen", async () => {
    const r = await listProducts(org.ctx(), { categoryId: org.categories["10"] });
    expect(r.items.map((i) => i.articleNumber)).toEqual(["100001"]);
  });

  it("paginiert serverseitig und sortiert stabil", async () => {
    const p1 = await listProducts(org.ctx(), { pageSize: 10, page: 1, sort: "articleNumber" });
    const p4 = await listProducts(org.ctx(), { pageSize: 10, page: 4, sort: "articleNumber" });
    expect(p1.total).toBe(32);
    expect(p1.items).toHaveLength(10);
    expect(p4.items).toHaveLength(2);
    expect(p1.items[0].articleNumber).toBe("100001");
  });

  it("filtert nach Status und Datenqualität", async () => {
    expect((await listProducts(org.ctx(), { status: "DRAFT" })).total).toBe(15);
    expect((await listProducts(org.ctx(), { maxQuality: 59 })).total).toBe(0);
  });

  it("lehnt ungültige Parameter verständlich ab", async () => {
    await expect(listProducts(org.ctx(), { pageSize: "5000" })).rejects.toBeInstanceOf(ValidationError);
    await expect(listProducts(org.ctx(), { sort: "password" })).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("Schutz buchungs- und revisionsrelevanter Daten", () => {
  it("verhindert Änderungen und Löschungen im Änderungsprotokoll", async () => {
    const p = await createProduct(org.ctx(), productInput(org));
    await expect(db.auditLog.updateMany({ where: { entityId: p.id }, data: { userName: "Manipuliert" } })).rejects.toThrow(/schreibgeschützt/);
    await expect(db.auditLog.deleteMany({ where: { entityId: p.id } })).rejects.toThrow(/schreibgeschützt/);
  });

  it("verhindert das Löschen von Artikeln auf Datenbankebene", async () => {
    const p = await createProduct(org.ctx(), productInput(org));
    await expect(db.product.delete({ where: { id: p.id } })).rejects.toThrow(/ausgelistet/);
  });

  it("erzwingt fachliche Prüfregeln auch auf Datenbankebene", async () => {
    const p = await createProduct(org.ctx(), productInput(org));
    await expect(db.product.update({ where: { id: p.id }, data: { minStock: "-5" } })).rejects.toThrow();
    await expect(db.product.update({ where: { id: p.id }, data: { articleNumber: "   " } })).rejects.toThrow();
  });
});
