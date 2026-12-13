import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { ConflictError, NotFoundError, ValidationError } from "@/server/errors";
import { isUuid, parse } from "@/modules/inventory/context";
import type { ServiceContext } from "./service";

/**
 * Varianten sowie Ersatz-, Alternativ- und Zubehörartikel (Phase 1).
 *
 * - **Variante:** Jede Variante ist ein vollwertiger Artikel (eigene Nummer, eigener Bestand und Preis)
 *   und gehört genau einem Hauptartikel. Eine Ebene: ein Hauptartikel ist selbst keine Variante, eine
 *   Variante hat keine Varianten. Merkmale je Variante, z. B. Farbe „Anthrazit“, Länge „2,5 m“.
 * - **Ersatzartikel (Nachfolger):** höchstens einer je Artikel, ohne Kreis. Wird vorgeschlagen, wenn ein
 *   Artikel gesperrt, ausgelistet oder auslaufend ist.
 * - **Alternativartikel:** gelten in beide Richtungen (einmal gespeichert, bei beiden Artikeln angezeigt).
 * - **Zubehör:** gilt nur in eine Richtung (Bohrmaschine → Bohrer).
 *
 * Jede Änderung steht in der Änderungshistorie beider Artikel.
 */

type Tx = Prisma.TransactionClient;
export type RelationType = "REPLACEMENT" | "ALTERNATIVE" | "ACCESSORY";
export const RELATION_LABELS: Record<RelationType, string> = { REPLACEMENT: "Ersatzartikel", ALTERNATIVE: "Alternativartikel", ACCESSORY: "Zubehör" };

export type LinkedProduct = { id: string; articleNumber: string; name: string; status: string };
export type ProductLinks = {
  parent: (LinkedProduct & { attributes: Record<string, string> }) | null;
  variants: (LinkedProduct & { attributes: Record<string, string> })[];
  /** Weitere Varianten desselben Hauptartikels (für Varianten) */
  siblings: (LinkedProduct & { attributes: Record<string, string> })[];
  replacement: (LinkedProduct & { relationId: string }) | null;
  /** Artikel, die diesen Artikel als Ersatz haben (Vorgänger) */
  replaces: (LinkedProduct & { relationId: string })[];
  alternatives: (LinkedProduct & { relationId: string })[];
  accessories: (LinkedProduct & { relationId: string })[];
  /** Artikel, zu denen dieser Artikel Zubehör ist */
  accessoryOf: (LinkedProduct & { relationId: string })[];
};

const productSelect = { id: true, articleNumber: true, name: true, status: true } satisfies Prisma.ProductSelect;
const linked = (p: LinkedProduct): LinkedProduct => ({ id: p.id, articleNumber: p.articleNumber, name: p.name, status: p.status });
const attrs = (v: unknown): Record<string, string> => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, String(x)])) : {});

// ─────────────────────────────────────────────────────────────
// Eingaben
// ─────────────────────────────────────────────────────────────

const attributesSchema = z
  .record(z.string(), z.string())
  .default({})
  .transform((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.trim(), v.trim()]).filter(([k, v]) => k && v)))
  .refine((r) => Object.keys(r).length <= 10, "Höchstens 10 Merkmale je Variante.")
  .refine((r) => Object.entries(r).every(([k, v]) => k.length <= 40 && String(v).length <= 80), "Merkmal höchstens 40, Wert höchstens 80 Zeichen.");
export const variantCreateSchema = z.object({ variantProductId: z.uuid({ error: "Bitte einen Artikel wählen." }), attributes: attributesSchema });
export const variantUpdateSchema = z.object({ attributes: attributesSchema });
export const relationCreateSchema = z.object({
  relatedProductId: z.uuid({ error: "Bitte einen Artikel wählen." }),
  type: z.enum(["REPLACEMENT", "ALTERNATIVE", "ACCESSORY"], { error: "Bitte die Art des Bezugs wählen." }),
});

/** Merkmale als Text „Farbe: Anthrazit; Länge: 2,5 m“ ↔ Objekt (Oberfläche und Import) */
export function parseAttributes(text: string): Record<string, string> {
  return Object.fromEntries(
    text
      .split(/[;\n]/)
      .map((p) => p.split(/[:=]/))
      .filter((p) => p.length >= 2)
      .map(([k, ...v]) => [k!.trim(), v.join(":").trim()])
      .filter(([k, v]) => k && v),
  );
}
export const formatAttributes = (a: Record<string, string>) => Object.entries(a).map(([k, v]) => `${k}: ${v}`).join("; ");

// ─────────────────────────────────────────────────────────────
// Lesen
// ─────────────────────────────────────────────────────────────

async function loadProduct(client: Tx | typeof db, organizationId: string, id: string, field = "productId") {
  const p = isUuid(id) ? await client.product.findFirst({ where: { id, organizationId }, select: productSelect }) : null;
  if (!p) {
    if (field === "productId") throw new NotFoundError("Artikel nicht gefunden.");
    throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { [field]: ["Artikel nicht gefunden."] });
  }
  return p;
}

export async function getProductLinks(ctx: ServiceContext, id: string): Promise<ProductLinks> {
  requirePermission(ctx, "product.read");
  await loadProduct(db, ctx.organizationId, id);
  const [asParent, asVariant, from, to] = await Promise.all([
    db.productVariant.findMany({ where: { parentProductId: id }, include: { variant: { select: productSelect } } }),
    db.productVariant.findUnique({ where: { variantProductId: id }, include: { parent: { select: productSelect } } }),
    db.productRelation.findMany({ where: { productId: id }, include: { relatedProduct: { select: productSelect } }, orderBy: { createdAt: "asc" } }),
    db.productRelation.findMany({ where: { relatedProductId: id }, include: { product: { select: productSelect } }, orderBy: { createdAt: "asc" } }),
  ]);
  const siblings = asVariant
    ? await db.productVariant.findMany({ where: { parentProductId: asVariant.parentProductId, variantProductId: { not: id } }, include: { variant: { select: productSelect } } })
    : [];
  const byNumber = <T extends { articleNumber: string }>(a: T, b: T) => a.articleNumber.localeCompare(b.articleNumber, "de", { numeric: true });
  const rep = from.find((r) => r.type === "REPLACEMENT");
  return {
    parent: asVariant ? { ...linked(asVariant.parent), attributes: attrs(asVariant.attributes) } : null,
    variants: asParent.map((v) => ({ ...linked(v.variant), attributes: attrs(v.attributes) })).sort(byNumber),
    siblings: siblings.map((v) => ({ ...linked(v.variant), attributes: attrs(v.attributes) })).sort(byNumber),
    replacement: rep ? { ...linked(rep.relatedProduct), relationId: rep.id } : null,
    replaces: to.filter((r) => r.type === "REPLACEMENT").map((r) => ({ ...linked(r.product), relationId: r.id })),
    alternatives: [
      ...from.filter((r) => r.type === "ALTERNATIVE").map((r) => ({ ...linked(r.relatedProduct), relationId: r.id })),
      ...to.filter((r) => r.type === "ALTERNATIVE").map((r) => ({ ...linked(r.product), relationId: r.id })),
    ].sort(byNumber),
    accessories: from.filter((r) => r.type === "ACCESSORY").map((r) => ({ ...linked(r.relatedProduct), relationId: r.id })).sort(byNumber),
    accessoryOf: to.filter((r) => r.type === "ACCESSORY").map((r) => ({ ...linked(r.product), relationId: r.id })).sort(byNumber),
  };
}

const SELLABLE = ["ACTIVE", "PHASE_OUT"];

/**
 * Vorschläge für einen Artikel, der nicht (mehr) verkauft werden soll: zuerst die Ersatzkette
 * (Nachfolger des Nachfolgers …) bis zum ersten verkaufbaren Artikel, dann verkaufbare Alternativen.
 */
export async function suggestionsFor(organizationId: string, productId: string, client: Tx | typeof db = db): Promise<LinkedProduct[]> {
  const out: LinkedProduct[] = [];
  const seen = new Set([productId]);
  let current = productId;
  for (let i = 0; i < 10; i++) {
    const r = await client.productRelation.findFirst({ where: { productId: current, type: "REPLACEMENT", product: { organizationId } }, include: { relatedProduct: { select: productSelect } } });
    if (!r || seen.has(r.relatedProductId)) break;
    seen.add(r.relatedProductId);
    if (SELLABLE.includes(r.relatedProduct.status)) {
      out.push(linked(r.relatedProduct));
      break;
    }
    current = r.relatedProductId;
  }
  const alts = await client.productRelation.findMany({
    where: { type: "ALTERNATIVE", OR: [{ productId }, { relatedProductId: productId }], product: { organizationId } },
    include: { product: { select: productSelect }, relatedProduct: { select: productSelect } },
  });
  for (const a of alts) {
    const other = a.productId === productId ? a.relatedProduct : a.product;
    if (!seen.has(other.id) && SELLABLE.includes(other.status)) {
      seen.add(other.id);
      out.push(linked(other));
    }
  }
  return out.slice(0, 3);
}

/** Satz für Fehlermeldungen an Kasse und Auftrag, z. B. „ Ersatz: 100234 Akkuschrauber 18 V.“ */
export async function suggestionText(organizationId: string, productId: string): Promise<string> {
  const s = await suggestionsFor(organizationId, productId);
  return s.length ? ` Vorschlag: ${s.map((p) => `${p.articleNumber} ${p.name}`).join(", ")}.` : "";
}

// ─────────────────────────────────────────────────────────────
// Schreiben
// ─────────────────────────────────────────────────────────────

async function audit(tx: Tx, ctx: ServiceContext, productId: string, action: string, field: string, change: { old: unknown; new: unknown }) {
  await tx.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "Product", entityId: productId, action, changes: { [field]: change } as Prisma.InputJsonValue, userId: ctx.userId, userName: ctx.userName } });
}
const label = (p: LinkedProduct) => `${p.articleNumber} ${p.name}`;

export async function addVariant(ctx: ServiceContext, parentId: string, input: unknown): Promise<ProductLinks> {
  requirePermission(ctx, "product.update");
  const v = parse(variantCreateSchema, input);
  await db.$transaction(async (tx) => {
    const parent = await loadProduct(tx, ctx.organizationId, parentId);
    const variant = await loadProduct(tx, ctx.organizationId, v.variantProductId, "variantProductId");
    const field = (msg: string) => new ValidationError(msg, { variantProductId: [msg] });
    if (parent.id === variant.id) throw field("Ein Artikel kann nicht seine eigene Variante sein.");
    if (await tx.productVariant.findUnique({ where: { variantProductId: parent.id } })) throw field(`${parent.articleNumber} ist selbst eine Variante. Bitte Varianten beim Hauptartikel anlegen.`);
    if (await tx.productVariant.findFirst({ where: { parentProductId: variant.id } })) throw field(`${variant.articleNumber} hat eigene Varianten und kann keine Variante sein.`);
    const existing = await tx.productVariant.findUnique({ where: { variantProductId: variant.id }, include: { parent: { select: productSelect } } });
    if (existing) throw field(existing.parentProductId === parent.id ? `${variant.articleNumber} ist schon eine Variante dieses Artikels.` : `${variant.articleNumber} ist schon Variante von ${label(existing.parent)}.`);
    await tx.productVariant.create({ data: { parentProductId: parent.id, variantProductId: variant.id, attributes: v.attributes } });
    await audit(tx, ctx, parent.id, "VARIANT_ADD", "variants", { old: null, new: `${label(variant)}${Object.keys(v.attributes).length ? ` (${formatAttributes(v.attributes)})` : ""}` });
    await audit(tx, ctx, variant.id, "VARIANT_ADD", "variantOf", { old: null, new: label(parent) });
  });
  return getProductLinks(ctx, parentId);
}

export async function updateVariant(ctx: ServiceContext, parentId: string, variantId: string, input: unknown): Promise<ProductLinks> {
  requirePermission(ctx, "product.update");
  const v = parse(variantUpdateSchema, input);
  await db.$transaction(async (tx) => {
    await loadProduct(tx, ctx.organizationId, parentId);
    const row = isUuid(variantId) ? await tx.productVariant.findFirst({ where: { parentProductId: parentId, variantProductId: variantId }, include: { variant: { select: productSelect } } }) : null;
    if (!row) throw new NotFoundError("Variante nicht gefunden.");
    await tx.productVariant.update({ where: { id: row.id }, data: { attributes: v.attributes } });
    await audit(tx, ctx, variantId, "VARIANT_UPDATE", "variantAttributes", { old: formatAttributes(attrs(row.attributes)) || null, new: formatAttributes(v.attributes) || null });
  });
  return getProductLinks(ctx, parentId);
}

export async function removeVariant(ctx: ServiceContext, parentId: string, variantId: string): Promise<ProductLinks> {
  requirePermission(ctx, "product.update");
  await db.$transaction(async (tx) => {
    const parent = await loadProduct(tx, ctx.organizationId, parentId);
    const row = isUuid(variantId) ? await tx.productVariant.findFirst({ where: { parentProductId: parentId, variantProductId: variantId }, include: { variant: { select: productSelect } } }) : null;
    if (!row) throw new NotFoundError("Variante nicht gefunden.");
    await tx.productVariant.delete({ where: { id: row.id } });
    await audit(tx, ctx, parent.id, "VARIANT_REMOVE", "variants", { old: label(row.variant), new: null });
    await audit(tx, ctx, row.variantProductId, "VARIANT_REMOVE", "variantOf", { old: label(parent), new: null });
  });
  return getProductLinks(ctx, parentId);
}

export async function addRelation(ctx: ServiceContext, productId: string, input: unknown): Promise<ProductLinks> {
  requirePermission(ctx, "product.update");
  const v = parse(relationCreateSchema, input);
  await db.$transaction(async (tx) => {
    const p = await loadProduct(tx, ctx.organizationId, productId);
    const r = await loadProduct(tx, ctx.organizationId, v.relatedProductId, "relatedProductId");
    const field = (msg: string) => new ValidationError(msg, { relatedProductId: [msg] });
    if (p.id === r.id) throw field("Ein Artikel kann nicht auf sich selbst verweisen.");
    if (v.type === "REPLACEMENT") {
      const current = await tx.productRelation.findFirst({ where: { productId: p.id, type: "REPLACEMENT" }, include: { relatedProduct: { select: productSelect } } });
      if (current) throw field(`${p.articleNumber} hat schon den Ersatzartikel ${label(current.relatedProduct)}. Bitte diesen zuerst entfernen.`);
      // Kein Kreis: folgt man den Nachfolgern von r, darf p nicht vorkommen
      let cur: string | null = r.id;
      for (let i = 0; cur && i < 50; i++) {
        if (cur === p.id) throw field(`${r.articleNumber} hat ${p.articleNumber} schon als (indirekten) Ersatzartikel. Ein Kreis ist nicht möglich.`);
        cur = (await tx.productRelation.findFirst({ where: { productId: cur, type: "REPLACEMENT" }, select: { relatedProductId: true } }))?.relatedProductId ?? null;
      }
    }
    const dup = await tx.productRelation.findFirst({
      where: v.type === "ALTERNATIVE" ? { type: "ALTERNATIVE", OR: [{ productId: p.id, relatedProductId: r.id }, { productId: r.id, relatedProductId: p.id }] } : { type: v.type, productId: p.id, relatedProductId: r.id },
    });
    if (dup) throw new ConflictError(`${r.articleNumber} ist schon als ${RELATION_LABELS[v.type]} eingetragen.`);
    await tx.productRelation.create({ data: { productId: p.id, relatedProductId: r.id, type: v.type } });
    const fieldName = v.type === "REPLACEMENT" ? "replacement" : v.type === "ALTERNATIVE" ? "alternatives" : "accessories";
    await audit(tx, ctx, p.id, "RELATION_ADD", fieldName, { old: null, new: label(r) });
    const back = v.type === "REPLACEMENT" ? "replaces" : v.type === "ALTERNATIVE" ? "alternatives" : "accessoryOf";
    await audit(tx, ctx, r.id, "RELATION_ADD", back, { old: null, new: label(p) });
  });
  return getProductLinks(ctx, productId);
}

export async function removeRelation(ctx: ServiceContext, productId: string, relationId: string): Promise<ProductLinks> {
  requirePermission(ctx, "product.update");
  await db.$transaction(async (tx) => {
    await loadProduct(tx, ctx.organizationId, productId);
    const row = isUuid(relationId)
      ? await tx.productRelation.findFirst({ where: { id: relationId, OR: [{ productId }, { relatedProductId: productId }] }, include: { product: { select: productSelect }, relatedProduct: { select: productSelect } } })
      : null;
    if (!row) throw new NotFoundError("Bezug nicht gefunden.");
    await tx.productRelation.delete({ where: { id: row.id } });
    const type = row.type as RelationType;
    const fieldName = type === "REPLACEMENT" ? "replacement" : type === "ALTERNATIVE" ? "alternatives" : "accessories";
    const back = type === "REPLACEMENT" ? "replaces" : type === "ALTERNATIVE" ? "alternatives" : "accessoryOf";
    await audit(tx, ctx, row.productId, "RELATION_REMOVE", fieldName, { old: label(row.relatedProduct), new: null });
    await audit(tx, ctx, row.relatedProductId, "RELATION_REMOVE", back, { old: label(row.product), new: null });
  });
  return getProductLinks(ctx, productId);
}
