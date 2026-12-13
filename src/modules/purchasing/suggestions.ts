import Decimal from "decimal.js";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { ConflictError, ValidationError } from "@/server/errors";
import { parse, type Clock, type InventoryContext } from "@/modules/inventory/context";
import { loadInventorySettings } from "@/modules/inventory/settings";
import { computeSuggestion, dailyDemand, lineValue, orderValue } from "./calc";
import { PLANNED_STATUSES } from "./labels";
import { addItemTx, berlinDay, createOrderTx, incomingByProduct, productPurchaseInclude, purchaseInfo } from "./orders";
import { loadPurchasingSettings } from "./settings";
import { suggestionAcceptSchema, suggestionQuerySchema } from "./schema";

/**
 * Bestellvorschlag nach dem Bestellpunktverfahren (Rechenweg in calc.ts). Grundlage je Artikel:
 * freier Bestand, Zulauf aus offenen Bestellungen, Mindest-/Sicherheits-/Höchstbestand,
 * Lieferzeit (Artikel beim Lieferanten → Lieferant → Artikelstamm) und der Tagesabsatz aus
 * Verkaufsbuchungen im eingestellten Zeitraum. Vorschläge werden nie automatisch bestellt:
 * die Einkäuferin prüft, ändert Mengen und erzeugt daraus Bestellentwürfe je Lieferant.
 */

export type SuggestionLine = {
  productId: string;
  articleNumber: string;
  name: string;
  unit: string;
  decimals: number;
  supplierArticleNumber: string | null;
  free: string;
  incoming: string;
  nextIncomingDate: string | null;
  minStock: string | null;
  safetyStock: string | null;
  targetStock: string | null;
  dailyDemand: string;
  leadTimeDays: number | null;
  reorderPoint: string | null;
  target: string | null;
  need: string;
  quantity: string;
  packSize: string | null;
  minOrderQuantity: string | null;
  purchaseUnit: { code: string; factor: string } | null;
  unitPrice: string | null;
  value: string | null;
  reasons: string[];
  /** Freier Bestand liegt unter dem Sicherheitsbestand oder ist negativ: dringend */
  urgent: boolean;
  /** Artikel steht bereits in einem Entwurf oder wartet auf Freigabe */
  planned: { id: string; number: string; status: string }[];
};

export type SuggestionGroup = {
  supplier: { id: string; label: string; minOrderValue: string | null; freeFreightFrom: string | null } | null;
  lines: SuggestionLine[];
  value: string;
};

export type SuggestionResult = { generatedAt: string; windowDays: number; groups: SuggestionGroup[]; counts: { lines: number; urgent: number; planned: number; withoutSupplier: number } };

const productInclude = {
  baseUnit: true,
  purchaseUnit: true,
  unitConversions: true,
  supplierProducts: { where: { isActive: true, supplier: { isActive: true } }, include: { supplier: true }, orderBy: [{ isPreferred: "desc" }, { createdAt: "asc" }] },
  supplierConditions: { where: { isActive: true, kind: "TIER_PRICE" } },
} satisfies Prisma.ProductInclude;

export async function buildSuggestions(ctx: InventoryContext, rawQuery: unknown = {}, clock: Clock = {}): Promise<SuggestionResult> {
  requirePermission(ctx, "purchase.read");
  const q = parse(suggestionQuerySchema, rawQuery);
  const now = clock.now ?? new Date();
  const settings = await loadPurchasingSettings(ctx.organizationId);
  const org = ctx.organizationId;
  const since = new Date(now.getTime() - settings.demandWindowDays * 86_400_000);

  const [products, freeRows, salesRows, incoming, plannedRows] = await Promise.all([
    db.product.findMany({ where: { organizationId: org, status: "ACTIVE" }, include: productInclude, orderBy: { articleNumber: "asc" } }),
    db.$queryRaw<{ product_id: string; free: Prisma.Decimal }[]>`
      SELECT product_id::text, sum(quantity) AS free FROM stock_balances
      WHERE organization_id = ${org}::uuid AND bucket = 'UNRESTRICTED' GROUP BY product_id`,
    db.$queryRaw<{ product_id: string; sold: Prisma.Decimal }[]>`
      SELECT m.product_id::text, sum(m.quantity) AS sold FROM stock_movements m
      JOIN stock_postings p ON p.id = m.posting_id
      WHERE m.organization_id = ${org}::uuid AND p.type = 'SALE' AND m.posted_at >= ${since} AND m.posted_at <= ${now}
      GROUP BY m.product_id`,
    // Kundenbestellungen sind für den Kunden reserviert und zählen nicht als Zulauf für die Disposition
    incomingByProduct(org, undefined, { excludeCustomerOrders: true }),
    db.purchaseOrderItem.findMany({ where: { order: { organizationId: org, status: { in: [...PLANNED_STATUSES] }, customerOrderId: null } }, include: { order: true } }),
  ]);
  const free = new Map(freeRows.map((r) => [r.product_id, r.free.toString()]));
  const sold = new Map(salesRows.map((r) => [r.product_id, r.sold.toString()]));
  const planned = new Map<string, SuggestionLine["planned"]>();
  for (const r of plannedRows) planned.set(r.productId, [...(planned.get(r.productId) ?? []), { id: r.order.id, number: r.order.number, status: r.order.status }]);

  const groups = new Map<string, SuggestionGroup>();
  for (const p of products) {
    const link = p.supplierProducts[0] ?? null;
    if (q.supplierId && link?.supplierId !== q.supplierId) continue;
    const info = link ? purchaseInfo(p, link.supplierId) : null;
    const leadTimeDays = link?.leadTimeDays ?? link?.supplier.leadTimeDays ?? p.replenishmentDays ?? null;
    const inc = incoming.get(p.id);
    const daily = dailyDemand(sold.get(p.id) ?? "0", settings.demandWindowDays);
    const s = computeSuggestion({
      free: free.get(p.id) ?? "0",
      incoming: inc?.quantity ?? "0",
      minStock: p.minStock?.toString() ?? null,
      safetyStock: p.safetyStock?.toString() ?? null,
      targetStock: p.targetStock?.toString() ?? null,
      leadTimeDays,
      dailyDemand: daily,
      packSize: info?.packSize ?? null,
      minOrderQuantity: info?.minOrderQuantity ?? null,
      decimals: p.baseUnit.decimals,
    });
    if (!s.triggered || new Decimal(s.quantity).lte(0)) continue;
    const freeQty = new Decimal(free.get(p.id) ?? "0");
    const purchaseUnit = info && info.units.length > 1 ? { code: info.units[1].code, factor: info.units[1].factor } : null;
    const price = info ? info.priceFor(s.quantity, berlinDay(now)).price : null;
    const line: SuggestionLine = {
      productId: p.id,
      articleNumber: p.articleNumber,
      name: p.name,
      unit: p.baseUnit.code,
      decimals: p.baseUnit.decimals,
      supplierArticleNumber: link?.supplierArticleNumber ?? null,
      free: freeQty.toFixed(3),
      incoming: inc?.quantity ?? "0.000",
      nextIncomingDate: inc?.nextDate ?? null,
      minStock: p.minStock?.toFixed(3) ?? null,
      safetyStock: p.safetyStock?.toFixed(3) ?? null,
      targetStock: p.targetStock?.toFixed(3) ?? null,
      dailyDemand: daily,
      leadTimeDays,
      reorderPoint: s.reorderPoint,
      target: s.target,
      need: s.need,
      quantity: s.quantity,
      packSize: info?.packSize ?? null,
      minOrderQuantity: info?.minOrderQuantity ?? null,
      purchaseUnit,
      unitPrice: price,
      value: price ? lineValue(s.quantity, price) : null,
      reasons: s.reasons,
      urgent: freeQty.lt(0) || (p.safetyStock !== null && freeQty.lt(p.safetyStock.toString())),
      planned: planned.get(p.id) ?? [],
    };
    const key = link?.supplierId ?? "";
    const g = groups.get(key) ?? {
      supplier: link ? { id: link.supplierId, label: `${link.supplier.supplierNumber} ${link.supplier.name}`, minOrderValue: link.supplier.minOrderValue?.toFixed(2) ?? null, freeFreightFrom: link.supplier.freeFreightFrom?.toFixed(2) ?? null } : null,
      lines: [],
      value: "0.00",
    };
    g.lines.push(line);
    groups.set(key, g);
  }
  const list = [...groups.values()].map((g) => ({ ...g, value: orderValue(g.lines.filter((l) => l.unitPrice && !l.planned.length).map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice! }))) }));
  list.sort((a, b) => (a.supplier === null ? 1 : b.supplier === null ? -1 : a.supplier.label.localeCompare(b.supplier.label, "de")));
  const lines = list.flatMap((g) => g.lines);
  return {
    generatedAt: now.toISOString(),
    windowDays: settings.demandWindowDays,
    groups: list,
    counts: { lines: lines.length, urgent: lines.filter((l) => l.urgent).length, planned: lines.filter((l) => l.planned.length).length, withoutSupplier: list.find((g) => g.supplier === null)?.lines.length ?? 0 },
  };
}

export type CreatedOrder = { id: string; number: string; supplierLabel: string; lines: number };

/**
 * Erzeugt aus ausgewählten Vorschlagszeilen je Lieferant einen Bestellentwurf (eine Transaktion).
 * Artikel, die bereits in einem Entwurf oder einer Freigabe beim selben Lieferanten stehen, werden
 * abgewiesen (schützt auch vor doppeltem Absenden).
 */
export async function createOrdersFromSuggestion(ctx: InventoryContext, input: unknown, clock: Clock = {}): Promise<CreatedOrder[]> {
  requirePermission(ctx, "purchase.order");
  const now = clock.now ?? new Date();
  const v = parse(suggestionAcceptSchema, input);
  const org = ctx.organizationId;
  const ids = [...new Set(v.lines.map((l) => l.productId))];
  if (ids.length !== v.lines.length) throw new ValidationError("Jeder Artikel darf nur einmal ausgewählt werden.", { lines: ["Artikel doppelt ausgewählt."] });

  let locationId = v.deliveryLocationId;
  if (!locationId) locationId = (await loadInventorySettings(org)).defaultReceivingLocationId;
  const location = locationId
    ? await db.warehouseLocation.findFirst({ where: { id: locationId, isActive: true, warehouse: { store: { organizationId: org } } } })
    : await db.warehouseLocation.findFirst({ where: { isActive: true, warehouse: { isActive: true, store: { organizationId: org } } }, orderBy: { createdAt: "asc" } });
  if (!location) throw new ValidationError("Bitte einen Lieferort wählen.", { deliveryLocationId: ["Kein aktiver Lagerplatz vorhanden."] });

  const products = await db.product.findMany({ where: { organizationId: org, id: { in: ids } }, include: productPurchaseInclude });
  if (products.length !== ids.length) throw new ValidationError("Mindestens ein Artikel wurde nicht gefunden.", { lines: ["Artikel nicht gefunden."] });
  const bySupplier = new Map<string, typeof v.lines>();
  for (const l of v.lines) bySupplier.set(l.supplierId, [...(bySupplier.get(l.supplierId) ?? []), l]);
  const suppliers = await db.supplier.findMany({ where: { organizationId: org, id: { in: [...bySupplier.keys()] }, isActive: true } });
  if (suppliers.length !== bySupplier.size) throw new ValidationError("Mindestens ein Lieferant existiert nicht oder ist deaktiviert.", { lines: ["Lieferant ungültig."] });

  return db.$transaction(async (tx) => {
    // Serialisiert gleichzeitige Übernahmen derselben Organisation (Doppelklick, zwei Tabs)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`purchase-suggestion:${org}`}))`;
    const conflicts = await tx.purchaseOrderItem.findMany({
      where: { productId: { in: ids }, order: { organizationId: org, status: { in: [...PLANNED_STATUSES] }, customerOrderId: null } },
      include: { order: true, product: true },
    });
    const clash = conflicts.filter((c) => bySupplier.get(c.order.supplierId)?.some((l) => l.productId === c.productId));
    if (clash.length) {
      throw new ConflictError(`Bereits in einer offenen Bestellung: ${clash.map((c) => `${c.product.articleNumber} (${c.order.number})`).join(", ")}. Bitte dort bearbeiten oder abwählen.`, { reason: "ALREADY_PLANNED", products: clash.map((c) => c.productId) });
    }
    const created: CreatedOrder[] = [];
    for (const [supplierId, lines] of bySupplier) {
      const supplier = suppliers.find((s) => s.id === supplierId)!;
      const leads = lines.map((l) => {
        const p = products.find((x) => x.id === l.productId)!;
        return p.supplierProducts.find((sp) => sp.supplierId === supplierId)?.leadTimeDays ?? supplier.leadTimeDays ?? p.replenishmentDays ?? null;
      });
      const lead = leads.some((x) => x !== null) ? Math.max(...leads.map((x) => x ?? 0)) : null;
      const expected = lead !== null ? berlinDay(new Date(now.getTime() + lead * 86_400_000)) : null;
      const order = await createOrderTx(tx, ctx, { supplierId, deliveryLocationId: location.id, expectedDeliveryDate: expected, note: null, source: "SUGGESTION" }, now);
      for (const l of lines) {
        const p = products.find((x) => x.id === l.productId)!;
        const info = purchaseInfo(p, supplierId);
        // In Einkaufseinheiten bestellen, wenn die Menge aufgeht (z. B. 200 Sack = 5 Paletten)
        const unit = [...info.units].reverse().find((u) => new Decimal(l.quantity).mod(u.factor).isZero()) ?? info.units[0];
        const orderQuantity = new Decimal(l.quantity).div(unit.factor).toFixed(3);
        await addItemTx(tx, order.id, supplierId, p, { orderQuantity, orderUnitId: unit.id, unitPrice: null, note: null }, berlinDay(now));
      }
      created.push({ id: order.id, number: order.number, supplierLabel: `${supplier.supplierNumber} ${supplier.name}`, lines: lines.length });
    }
    return created;
  });
}
