import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { createProduct, getProductHistory } from "@/modules/products/service";
import { addRelation, addVariant, getProductLinks, parseAttributes, removeRelation, removeVariant, suggestionsFor, updateVariant } from "@/modules/products/relations";
import { createTestOrg, productInput, resetDatabase, type TestOrg } from "../support/fixtures";

let org: TestOrg;

beforeEach(async () => {
  await resetDatabase();
  org = await createTestOrg();
});

const make = async (over: Record<string, unknown> = {}) => createProduct(org.ctx(), productInput(org, over));
const setStatus = (id: string, status: "ACTIVE" | "BLOCKED" | "DELISTED" | "PHASE_OUT") => db.product.update({ where: { id }, data: { status } });

describe("Varianten", () => {
  it("ordnet Varianten mit Merkmalen einem Hauptartikel zu, ändert und löst sie", async () => {
    const main = await make({ name: "Laminat Eiche" });
    const a = await make({ name: "Laminat Eiche hell" });
    const b = await make({ name: "Laminat Eiche dunkel" });
    await expect(addVariant(org.ctx("VERKAUF"), main.id, { variantProductId: a.id })).rejects.toBeInstanceOf(ForbiddenError);
    await addVariant(org.ctx(), main.id, { variantProductId: a.id, attributes: { Farbe: " hell ", Stärke: "8 mm", leer: " " } });
    const links = await addVariant(org.ctx(), main.id, { variantProductId: b.id, attributes: parseAttributes("Farbe: dunkel; Stärke: 8 mm") });
    expect(links.variants).toHaveLength(2);
    expect(links.variants.find((v) => v.id === a.id)?.attributes).toEqual({ Farbe: "hell", Stärke: "8 mm" });
    expect(links.variants.find((v) => v.id === b.id)?.attributes).toEqual({ Farbe: "dunkel", Stärke: "8 mm" });

    const asVariant = await getProductLinks(org.ctx("VERKAUF"), a.id);
    expect(asVariant.parent).toMatchObject({ id: main.id, attributes: { Farbe: "hell" } });
    expect(asVariant.siblings.map((s) => s.id)).toEqual([b.id]);

    await updateVariant(org.ctx(), main.id, a.id, { attributes: { Farbe: "natur" } });
    expect((await getProductLinks(org.ctx(), a.id)).parent?.attributes).toEqual({ Farbe: "natur" });

    await removeVariant(org.ctx(), main.id, b.id);
    expect((await getProductLinks(org.ctx(), main.id)).variants.map((v) => v.id)).toEqual([a.id]);
    expect((await getProductLinks(org.ctx(), b.id)).parent).toBeNull();
    await expect(removeVariant(org.ctx(), main.id, b.id)).rejects.toBeInstanceOf(NotFoundError);

    const history = await getProductHistory(org.ctx(), main.id);
    expect(history.map((h) => h.action)).toEqual(expect.arrayContaining(["VARIANT_ADD", "VARIANT_REMOVE"]));
    expect((await getProductHistory(org.ctx(), a.id)).map((h) => h.action)).toEqual(expect.arrayContaining(["VARIANT_ADD", "VARIANT_UPDATE"]));
  });

  it("erlaubt nur eine Ebene und je Artikel höchstens einen Hauptartikel", async () => {
    const main = await make();
    const other = await make();
    const v = await make();
    const w = await make();
    await expect(addVariant(org.ctx(), main.id, { variantProductId: main.id })).rejects.toThrow(/eigene Variante/);
    await addVariant(org.ctx(), main.id, { variantProductId: v.id });
    await expect(addVariant(org.ctx(), main.id, { variantProductId: v.id })).rejects.toThrow(/schon eine Variante dieses Artikels/);
    await expect(addVariant(org.ctx(), other.id, { variantProductId: v.id })).rejects.toThrow(/schon Variante von/);
    await expect(addVariant(org.ctx(), v.id, { variantProductId: w.id })).rejects.toThrow(/selbst eine Variante/);
    await expect(addVariant(org.ctx(), other.id, { variantProductId: main.id })).rejects.toThrow(/eigene Varianten/);
    await expect(addVariant(org.ctx(), main.id, { variantProductId: w.id, attributes: { [`x`.repeat(41)]: "y" } })).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("Ersatz-, Alternativ- und Zubehörartikel", () => {
  it("pflegt Bezüge in beide Richtungen sichtbar und verhindert Doppel und Kreise", async () => {
    const [old, succ, next, alt, acc] = [await make(), await make(), await make(), await make(), await make()];
    await addRelation(org.ctx(), old.id, { relatedProductId: succ.id, type: "REPLACEMENT" });
    await expect(addRelation(org.ctx(), old.id, { relatedProductId: next.id, type: "REPLACEMENT" })).rejects.toThrow(/hat schon den Ersatzartikel/);
    await addRelation(org.ctx(), succ.id, { relatedProductId: next.id, type: "REPLACEMENT" });
    await expect(addRelation(org.ctx(), next.id, { relatedProductId: old.id, type: "REPLACEMENT" })).rejects.toThrow(/Kreis/);
    await addRelation(org.ctx(), old.id, { relatedProductId: alt.id, type: "ALTERNATIVE" });
    await expect(addRelation(org.ctx(), alt.id, { relatedProductId: old.id, type: "ALTERNATIVE" })).rejects.toBeInstanceOf(ConflictError);
    await addRelation(org.ctx(), old.id, { relatedProductId: acc.id, type: "ACCESSORY" });
    await expect(addRelation(org.ctx(), old.id, { relatedProductId: old.id, type: "ACCESSORY" })).rejects.toThrow(/sich selbst/);

    const l = await getProductLinks(org.ctx(), old.id);
    expect(l.replacement?.id).toBe(succ.id);
    expect(l.alternatives.map((x) => x.id)).toEqual([alt.id]);
    expect(l.accessories.map((x) => x.id)).toEqual([acc.id]);
    const fromAlt = await getProductLinks(org.ctx(), alt.id);
    expect(fromAlt.alternatives.map((x) => x.id)).toEqual([old.id]);
    expect((await getProductLinks(org.ctx(), succ.id)).replaces.map((x) => x.id)).toEqual([old.id]);
    expect((await getProductLinks(org.ctx(), acc.id)).accessoryOf.map((x) => x.id)).toEqual([old.id]);

    // Entfernen geht auch vom anderen Artikel aus
    await removeRelation(org.ctx(), alt.id, fromAlt.alternatives[0]!.relationId);
    expect((await getProductLinks(org.ctx(), old.id)).alternatives).toEqual([]);
    expect((await getProductHistory(org.ctx(), alt.id)).map((h) => h.action)).toEqual(expect.arrayContaining(["RELATION_ADD", "RELATION_REMOVE"]));
  });

  it("schlägt den ersten verkaufbaren Nachfolger und verkaufbare Alternativen vor", async () => {
    const [a, b, c, alt, blockedAlt] = [await make(), await make(), await make(), await make(), await make()];
    await addRelation(org.ctx(), a.id, { relatedProductId: b.id, type: "REPLACEMENT" });
    await addRelation(org.ctx(), b.id, { relatedProductId: c.id, type: "REPLACEMENT" });
    await addRelation(org.ctx(), alt.id, { relatedProductId: a.id, type: "ALTERNATIVE" });
    await addRelation(org.ctx(), a.id, { relatedProductId: blockedAlt.id, type: "ALTERNATIVE" });
    for (const p of [b, c, alt, blockedAlt]) await setStatus(p.id, "ACTIVE");
    await setStatus(a.id, "BLOCKED");
    await setStatus(blockedAlt.id, "BLOCKED");
    expect((await suggestionsFor(org.id, a.id)).map((p) => p.id)).toEqual([b.id, alt.id]);
    await setStatus(b.id, "DELISTED");
    expect((await suggestionsFor(org.id, a.id)).map((p) => p.id)).toEqual([c.id, alt.id]);
  });
});
