import Decimal from "decimal.js";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { ConflictError, NotFoundError, ValidationError } from "@/server/errors";
import { enqueueReceiptLabels } from "@/modules/labels/queue";
import { actorOf, isUuid, parse, type Clock, type InventoryContext } from "@/modules/inventory/context";
import { DIFFERENCE_KIND_LABELS } from "@/modules/inventory/labels";
import { postStockTx, TX_OPTIONS, type StockIssue } from "@/modules/inventory/ledger";
import { nextDocumentNumber } from "@/modules/inventory/numbers";
import { checkQuantity, receiptDeviation } from "@/modules/inventory/quantity";
import { findProductByCode, type ScannedProduct } from "@/modules/inventory/service";
import { loadInventorySettings } from "@/modules/inventory/settings";
import { receiptCancelSchema, receiptCreateSchema, receiptItemUpdateSchema, receiptScanSchema, receiptUpdateSchema } from "@/modules/inventory/schema";
import { applyReceiptToOrderTx, orderForReceipt } from "@/modules/purchasing/orders";
import { releaseFromReceiptTx, reserveFromReceiptTx } from "@/modules/sales/orders";
import { activeReturnsForReceipt } from "@/modules/returns/supplier";

/**
 * Digitaler Wareneingang: Lieferschein erfassen, Ware scannen, Mengen und Differenzen prüfen, buchen.
 * Beim Buchen entstehen in einer Transaktion: Bestandsbuchung (idempotent über "GR:<id>"),
 * Differenzprotokoll, Einräumaufträge und – je nach Einstellung – ein Preisschild-Druckauftrag.
 * Mit Bestellbezug (Phase 4) kommen Positionen und Sollmengen aus der offenen Bestellmenge; beim
 * Buchen und beim Storno wird die gelieferte Menge in der Bestellung fortgeschrieben. Ohne
 * Bestellbezug dient die Lieferscheinmenge als Sollmenge.
 */

export type DifferenceKind = keyof typeof DIFFERENCE_KIND_LABELS;
export type Difference = { productId: string; articleNumber: string; name: string; kind: DifferenceKind; expected: string | null; received: string; damaged: string; quantity: string; message: string };

export type ReceiptItemView = {
  id: string;
  productId: string;
  articleNumber: string;
  name: string;
  unit: string;
  decimals: number;
  gtin: string | null;
  locationId: string;
  locationCode: string;
  expectedQuantity: string | null;
  receivedQuantity: string;
  damagedQuantity: string;
  isUnexpected: boolean;
  rejected: boolean;
  scanCount: number;
  note: string | null;
  /** Position gehört zu einer Bestellposition (Sollmenge = offene Bestellmenge) */
  onOrder: boolean;
  deviation: { kind: "OVER" | "UNDER" | null; quantity: string };
};

export type ReceiptView = {
  id: string;
  number: string;
  status: "DRAFT" | "POSTED" | "CANCELLED";
  supplierId: string;
  supplierLabel: string;
  deliveryNoteNumber: string;
  deliveryNoteDate: string | null;
  purchaseOrderReference: string | null;
  purchaseOrder: { id: string; number: string; status: string } | null;
  locationId: string;
  locationLabel: string;
  storeId: string;
  note: string | null;
  version: number;
  createdByName: string;
  createdAt: string;
  postedAt: string | null;
  postedByName: string | null;
  cancelledAt: string | null;
  cancelledByName: string | null;
  cancelReason: string | null;
  postingId: string | null;
  items: ReceiptItemView[];
  differences: Difference[];
  labelJob: { id: string; status: string; labelCount: number } | null;
  putaway: { id: string; articleNumber: string; name: string; locationCode: string; quantity: string; status: "OPEN" | "DONE"; doneAt: string | null; doneByName: string | null }[];
  totals: { lines: number; received: string; damaged: string; differences: number };
};

const receiptInclude = {
  supplier: true,
  purchaseOrder: true,
  location: { include: { warehouse: { include: { store: true } } } },
  items: { orderBy: { createdAt: "asc" }, include: { product: { include: { baseUnit: true, barcodes: { where: { isPrimary: true } } } }, location: true } },
  putawayTasks: { orderBy: { createdAt: "asc" }, include: { product: true, location: true } },
} satisfies Prisma.GoodsReceiptInclude;
type ReceiptRow = Prisma.GoodsReceiptGetPayload<{ include: typeof receiptInclude }>;

const q3 = (d: { toFixed: (n: number) => string } | null) => (d === null ? null : d.toFixed(3));
const fmt = (s: string | null) => (s === null ? "–" : Number(s).toLocaleString("de-DE", { maximumFractionDigits: 3 }));

function itemView(i: ReceiptRow["items"][number]): ReceiptItemView {
  const expected = q3(i.expectedQuantity);
  const received = i.receivedQuantity.toFixed(3);
  const damaged = i.damagedQuantity.toFixed(3);
  const dev = receiptDeviation(expected, received, damaged);
  return {
    id: i.id,
    productId: i.productId,
    articleNumber: i.product.articleNumber,
    name: i.product.name,
    unit: i.product.baseUnit.code,
    decimals: i.product.baseUnit.decimals,
    gtin: i.product.barcodes[0]?.code ?? null,
    locationId: i.locationId,
    locationCode: i.location.code,
    expectedQuantity: expected,
    receivedQuantity: received,
    damagedQuantity: damaged,
    isUnexpected: i.isUnexpected,
    rejected: i.rejected,
    scanCount: i.scanCount,
    note: i.note,
    onOrder: i.purchaseOrderItemId !== null,
    deviation: { kind: dev.kind, quantity: dev.quantity.toFixed(3) },
  };
}

/**
 * Differenzprotokoll: Über-/Unterlieferung, Beschädigung, Falschlieferung, Zurückweisung.
 * basis "ORDER": Sollmenge ist die offene Bestellmenge; sonst die Menge laut Lieferschein.
 */
export function computeDifferences(items: ReceiptItemView[], basis: "ORDER" | "DELIVERY_NOTE" = "DELIVERY_NOTE"): Difference[] {
  const out: Difference[] = [];
  const ref = basis === "ORDER" ? "bestellt" : "auf dem Lieferschein";
  for (const i of items) {
    const base = { productId: i.productId, articleNumber: i.articleNumber, name: i.name, expected: i.expectedQuantity, received: i.receivedQuantity, damaged: i.damagedQuantity };
    const total = new Decimal(i.receivedQuantity).plus(i.damagedQuantity);
    if (i.rejected) {
      out.push({ ...base, kind: "REJECTED", quantity: total.toFixed(3), message: `${fmt(total.toFixed(3))} ${i.unit} zurückgewiesen, nicht eingebucht${i.note ? ` (${i.note})` : ""}.` });
      continue;
    }
    if (i.isUnexpected) {
      const msg = basis === "ORDER" ? "Artikel steht nicht auf der Bestellung." : "Artikel ist nicht im Sortiment dieses Lieferanten bzw. stand nicht auf dem Lieferschein.";
      out.push({ ...base, kind: "UNEXPECTED", quantity: total.toFixed(3), message: msg });
    }
    if (i.deviation.kind === "OVER") out.push({ ...base, kind: "OVER", quantity: i.deviation.quantity, message: `${fmt(i.deviation.quantity)} ${i.unit} mehr geliefert als ${ref} (${fmt(i.expectedQuantity)}).` });
    if (i.deviation.kind === "UNDER") {
      const rest = basis === "ORDER" && i.onOrder ? " Rest bleibt in der Bestellung offen." : "";
      out.push({ ...base, kind: "UNDER", quantity: i.deviation.quantity, message: `${fmt(i.deviation.quantity)} ${i.unit} weniger geliefert als ${ref} (${fmt(i.expectedQuantity)}).${rest}` });
    }
    if (new Decimal(i.damagedQuantity).gt(0)) out.push({ ...base, kind: "DAMAGED", quantity: i.damagedQuantity, message: `${fmt(i.damagedQuantity)} ${i.unit} beschädigt, als beschädigter Bestand eingebucht.` });
  }
  return out;
}

async function toView(r: ReceiptRow): Promise<ReceiptView> {
  const items = r.items.map(itemView);
  const job = r.labelJobId ? await db.labelPrintJob.findUnique({ where: { id: r.labelJobId }, include: { items: { select: { quantity: true } } } }) : null;
  const differences = r.status === "DRAFT" ? computeDifferences(items, r.purchaseOrderId ? "ORDER" : "DELIVERY_NOTE") : (r.differences as unknown as Difference[]);
  const l = r.location;
  return {
    id: r.id,
    number: r.number,
    status: r.status,
    supplierId: r.supplierId,
    supplierLabel: `${r.supplier.supplierNumber} ${r.supplier.name}`,
    deliveryNoteNumber: r.deliveryNoteNumber,
    deliveryNoteDate: r.deliveryNoteDate?.toISOString().slice(0, 10) ?? null,
    purchaseOrderReference: r.purchaseOrderReference,
    purchaseOrder: r.purchaseOrder ? { id: r.purchaseOrder.id, number: r.purchaseOrder.number, status: r.purchaseOrder.status } : null,
    locationId: r.locationId,
    locationLabel: `${l.warehouse.store.code} · ${l.warehouse.code} · ${l.code}`,
    storeId: l.warehouse.storeId,
    note: r.note,
    version: r.version,
    createdByName: r.createdByName,
    createdAt: r.createdAt.toISOString(),
    postedAt: r.postedAt?.toISOString() ?? null,
    postedByName: r.postedByName,
    cancelledAt: r.cancelledAt?.toISOString() ?? null,
    cancelledByName: r.cancelledByName,
    cancelReason: r.cancelReason,
    postingId: r.postingId,
    items,
    differences,
    labelJob: job ? { id: job.id, status: job.status, labelCount: job.items.reduce((s, i) => s + i.quantity, 0) } : null,
    putaway: r.putawayTasks.map((t) => ({ id: t.id, articleNumber: t.product.articleNumber, name: t.product.name, locationCode: t.location.code, quantity: t.quantity.toFixed(3), status: t.status, doneAt: t.doneAt?.toISOString() ?? null, doneByName: t.doneByName })),
    totals: {
      lines: items.length,
      received: items.filter((i) => !i.rejected).reduce((s, i) => s.plus(i.receivedQuantity), new Decimal(0)).toFixed(3),
      damaged: items.filter((i) => !i.rejected).reduce((s, i) => s.plus(i.damagedQuantity), new Decimal(0)).toFixed(3),
      differences: differences.length,
    },
  };
}

async function loadRow(organizationId: string, id: string, client: Prisma.TransactionClient | typeof db = db): Promise<ReceiptRow> {
  if (!isUuid(id)) throw new NotFoundError("Wareneingang nicht gefunden.");
  const r = await client.goodsReceipt.findFirst({ where: { id, organizationId }, include: receiptInclude });
  if (!r) throw new NotFoundError("Wareneingang nicht gefunden.");
  return r;
}

export async function getReceipt(ctx: InventoryContext, id: string): Promise<ReceiptView> {
  requirePermission(ctx, "receiving.process");
  return toView(await loadRow(ctx.organizationId, id));
}

export type ReceiptSummary = { id: string; number: string; status: ReceiptView["status"]; supplierLabel: string; deliveryNoteNumber: string; lines: number; differences: number; createdAt: string; createdByName: string; postedAt: string | null; openPutaway: number };

export async function listReceipts(ctx: InventoryContext, query: { status?: string } = {}): Promise<ReceiptSummary[]> {
  requirePermission(ctx, "receiving.process");
  const status = query.status === "ALL" ? undefined : query.status === "POSTED" ? ("POSTED" as const) : query.status === "CANCELLED" ? ("CANCELLED" as const) : ("DRAFT" as const);
  const rows = await db.goodsReceipt.findMany({
    where: { organizationId: ctx.organizationId, ...(status ? { status } : {}) },
    include: { supplier: true, _count: { select: { items: true, putawayTasks: { where: { status: "OPEN" } } } } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    status: r.status,
    supplierLabel: `${r.supplier.supplierNumber} ${r.supplier.name}`,
    deliveryNoteNumber: r.deliveryNoteNumber,
    lines: r._count.items,
    differences: Array.isArray(r.differences) ? r.differences.length : 0,
    createdAt: r.createdAt.toISOString(),
    createdByName: r.createdByName,
    postedAt: r.postedAt?.toISOString() ?? null,
    openPutaway: r._count.putawayTasks,
  }));
}

async function assertLocation(organizationId: string, locationId: string, field = "locationId") {
  const loc = await db.warehouseLocation.findFirst({ where: { id: locationId, isActive: true, warehouse: { store: { organizationId } } } });
  if (!loc) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { [field]: ["Lagerplatz existiert nicht oder ist deaktiviert."] });
  return loc;
}

async function duplicateOf(organizationId: string, supplierId: string, deliveryNoteNumber: string, exceptId?: string) {
  const rows = await db.$queryRaw<{ id: string; number: string }[]>`
    SELECT id::text, number FROM goods_receipts
    WHERE organization_id = ${organizationId}::uuid AND supplier_id = ${supplierId}::uuid AND status <> 'CANCELLED'
      AND lower(trim(delivery_note_number)) = lower(trim(${deliveryNoteNumber})) ${exceptId ? Prisma.sql`AND id <> ${exceptId}::uuid` : Prisma.empty}
    LIMIT 1`;
  return rows[0] ?? null;
}

const duplicateError = (d: { id: string; number: string }) =>
  new ConflictError(`Dieser Lieferschein wurde bereits erfasst (${d.number}). Ein Lieferschein kann nur einmal eingebucht werden.`, { reason: "DUPLICATE_DELIVERY_NOTE", receiptId: d.id });

export async function createReceipt(ctx: InventoryContext, input: unknown, clock: Clock = {}): Promise<ReceiptView> {
  requirePermission(ctx, "receiving.process");
  const now = clock.now ?? new Date();
  const v = parse(receiptCreateSchema, input);
  const supplier = await db.supplier.findFirst({ where: { id: v.supplierId, organizationId: ctx.organizationId } });
  if (!supplier || !supplier.isActive) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { supplierId: ["Lieferant existiert nicht oder ist inaktiv."] });
  await assertLocation(ctx.organizationId, v.locationId);
  const dup = await duplicateOf(ctx.organizationId, v.supplierId, v.deliveryNoteNumber);
  if (dup) throw duplicateError(dup);
  let id: string;
  try {
    id = await db.$transaction(async (tx) => {
      const order = v.purchaseOrderId ? await orderForReceipt(tx, ctx.organizationId, v.purchaseOrderId, v.supplierId) : null;
      if (order) {
        // Eine Bestellung wird immer nur in einem Wareneingang gleichzeitig erfasst (Sollmengen eindeutig)
        await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${order.id}::uuid FOR UPDATE`;
        const open = await tx.goodsReceipt.findFirst({ where: { purchaseOrderId: order.id, status: "DRAFT" } });
        if (open) throw new ConflictError(`Zu dieser Bestellung ist bereits ein Wareneingang in Erfassung (${open.number}).`, { reason: "OPEN_RECEIPT", receiptId: open.id });
      }
      const number = await nextDocumentNumber(tx, ctx.organizationId, "WE", now);
      const r = await tx.goodsReceipt.create({
        data: {
          organizationId: ctx.organizationId,
          number,
          supplierId: v.supplierId,
          deliveryNoteNumber: v.deliveryNoteNumber,
          deliveryNoteDate: v.deliveryNoteDate ? new Date(`${v.deliveryNoteDate}T00:00:00.000Z`) : null,
          purchaseOrderReference: v.purchaseOrderReference ?? order?.number ?? null,
          purchaseOrderId: order?.id ?? null,
          locationId: v.locationId,
          note: v.note,
          createdById: ctx.userId,
          createdByName: ctx.userName,
          createdAt: now,
        },
      });
      if (order) {
        // Offene Bestellpositionen als Sollmengen übernehmen; Artikel mit Standardlagerplatz dort einbuchen
        const open = order.items.filter((i) => i.quantity.gt(i.receivedQuantity));
        const codes = [...new Set(open.map((i) => i.product.defaultLocation).filter((c): c is string => Boolean(c)))];
        const locs = codes.length ? await tx.warehouseLocation.findMany({ where: { code: { in: codes }, isActive: true, warehouse: { store: { organizationId: ctx.organizationId } } }, orderBy: { createdAt: "asc" } }) : [];
        if (open.length) {
          await tx.goodsReceiptItem.createMany({
            data: open.map((i) => ({
              receiptId: r.id,
              productId: i.productId,
              purchaseOrderItemId: i.id,
              locationId: locs.find((l) => l.code === i.product.defaultLocation)?.id ?? v.locationId,
              expectedQuantity: i.quantity.minus(i.receivedQuantity).toFixed(3),
              receivedQuantity: 0,
              damagedQuantity: 0,
            })),
          });
        }
      }
      await tx.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "GoodsReceipt", entityId: r.id, action: "CREATE", changes: { number, supplierId: v.supplierId, deliveryNoteNumber: v.deliveryNoteNumber, purchaseOrderId: order?.id ?? null }, userId: ctx.userId, userName: ctx.userName } });
      return r.id;
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const d = await duplicateOf(ctx.organizationId, v.supplierId, v.deliveryNoteNumber);
      if (d) throw duplicateError(d);
    }
    throw e;
  }
  return getReceipt(ctx, id);
}

async function loadDraft(ctx: InventoryContext, id: string) {
  const r = await loadRow(ctx.organizationId, id);
  if (r.status !== "DRAFT") throw new ConflictError(r.status === "POSTED" ? "Der Wareneingang ist bereits gebucht und kann nicht mehr geändert werden." : "Der Wareneingang wurde verworfen.");
  return r;
}

export async function updateReceipt(ctx: InventoryContext, id: string, input: unknown): Promise<ReceiptView> {
  requirePermission(ctx, "receiving.process");
  const v = parse(receiptUpdateSchema, input);
  const r = await loadDraft(ctx, id);
  await assertLocation(ctx.organizationId, v.locationId);
  const dup = await duplicateOf(ctx.organizationId, r.supplierId, v.deliveryNoteNumber, r.id);
  if (dup) throw duplicateError(dup);
  const updated = await db.goodsReceipt.updateMany({
    where: { id, status: "DRAFT", version: v.version },
    data: {
      deliveryNoteNumber: v.deliveryNoteNumber,
      deliveryNoteDate: v.deliveryNoteDate ? new Date(`${v.deliveryNoteDate}T00:00:00.000Z`) : null,
      purchaseOrderReference: v.purchaseOrderReference,
      locationId: v.locationId,
      note: v.note,
      version: { increment: 1 },
    },
  });
  if (updated.count === 0) throw new ConflictError("Der Wareneingang wurde zwischenzeitlich geändert. Bitte neu laden.", { reason: "STALE_VERSION" });
  return getReceipt(ctx, id);
}

function assertUnitQuantity(value: string, p: { decimals: number; unit: string }, field: string) {
  const c = checkQuantity(value, { unitDecimals: p.decimals, unitLabel: p.unit, allowZero: true });
  if (!c.ok) throw new ValidationError(c.message, { [field]: [c.message] });
}

export type ScanResult = { item: ReceiptItemView; product: ScannedProduct; created: boolean; message: string };

/** Scan bzw. Artikel hinzufügen: erhöht die erhaltene (oder beschädigte) Menge der Position. */
export async function scanReceiptItem(ctx: InventoryContext, id: string, input: unknown): Promise<ScanResult> {
  requirePermission(ctx, "receiving.process");
  const v = parse(receiptScanSchema, input);
  const r = await loadDraft(ctx, id);
  let product: ScannedProduct | null;
  if (v.productId) {
    const p = await db.product.findFirst({ where: { id: v.productId, organizationId: ctx.organizationId }, include: { baseUnit: true } });
    product = p ? { id: p.id, articleNumber: p.articleNumber, name: p.name, unit: p.baseUnit.code, decimals: p.baseUnit.decimals, defaultLocation: p.defaultLocation, status: p.status } : null;
  } else {
    product = await findProductByCode(ctx.organizationId, v.code!, r.supplierId);
  }
  if (!product) {
    const msg = v.code ? `Unbekannter Code „${v.code}“. Bitte den Artikel im Artikelstamm anlegen oder per Suche wählen.` : "Artikel nicht gefunden.";
    throw new ValidationError(msg, { code: [msg] });
  }
  if (product.status === "DELISTED") throw new ValidationError(`Artikel ${product.articleNumber} ist ausgelistet.`, { code: [`Artikel ${product.articleNumber} ist ausgelistet.`] });
  assertUnitQuantity(v.quantity, product, "quantity");

  const existing = r.items.find((i) => i.productId === product.id);
  let locationId = existing?.locationId ?? r.locationId;
  if (!existing && product.defaultLocation) {
    const match = await db.warehouseLocation.findFirst({ where: { code: product.defaultLocation, isActive: true, warehouse: { store: { organizationId: ctx.organizationId } } }, orderBy: { createdAt: "asc" } });
    if (match) locationId = match.id;
  }
  // Mit Bestellbezug: erwartet ist, was auf der Bestellung steht; sonst, was der Lieferant laut Stammdaten führt
  const orderItem = r.purchaseOrderId ? await db.purchaseOrderItem.findFirst({ where: { orderId: r.purchaseOrderId, productId: product.id } }) : null;
  const known = r.purchaseOrderId ? orderItem : await db.supplierProduct.findFirst({ where: { supplierId: r.supplierId, productId: product.id } });
  const received = v.damaged ? "0" : v.quantity;
  const damaged = v.damaged ? v.quantity : "0";
  // Atomar hochzählen: gleichzeitige Scans desselben Artikels gehen nicht verloren
  await db.$executeRaw`
    INSERT INTO goods_receipt_items (id, receipt_id, product_id, location_id, purchase_order_item_id, received_quantity, damaged_quantity, is_unexpected, scan_count, created_at, updated_at)
    VALUES (gen_random_uuid(), ${r.id}::uuid, ${product.id}::uuid, ${locationId}::uuid, ${orderItem?.id ?? null}::uuid, ${received}::numeric, ${damaged}::numeric, ${!known}, 1, now(), now())
    ON CONFLICT (receipt_id, product_id) DO UPDATE SET
      received_quantity = goods_receipt_items.received_quantity + EXCLUDED.received_quantity,
      damaged_quantity = goods_receipt_items.damaged_quantity + EXCLUDED.damaged_quantity,
      scan_count = goods_receipt_items.scan_count + 1,
      updated_at = now()`;
  const row = (await loadRow(ctx.organizationId, id)).items.find((i) => i.productId === product.id)!;
  const item = itemView(row);
  const total = fmt(new Decimal(item.receivedQuantity).plus(item.damagedQuantity).toFixed(3));
  return {
    item,
    product,
    created: !existing,
    message: `${product.articleNumber} ${product.name}: ${v.damaged ? "beschädigt " : ""}+${fmt(v.quantity)} → ${total} ${product.unit}${item.isUnexpected ? (r.purchaseOrderId ? " (nicht bestellt)" : " (nicht im Sortiment des Lieferanten)") : ""}`,
  };
}

export async function updateReceiptItem(ctx: InventoryContext, id: string, itemId: string, input: unknown): Promise<ReceiptItemView> {
  requirePermission(ctx, "receiving.process");
  const v = parse(receiptItemUpdateSchema, input);
  const r = await loadDraft(ctx, id);
  const item = r.items.find((i) => i.id === itemId);
  if (!item) throw new NotFoundError("Position nicht gefunden.");
  const unit = { decimals: item.product.baseUnit.decimals, unit: item.product.baseUnit.code };
  assertUnitQuantity(v.receivedQuantity, unit, "receivedQuantity");
  assertUnitQuantity(v.damagedQuantity, unit, "damagedQuantity");
  if (v.expectedQuantity !== null) assertUnitQuantity(v.expectedQuantity, unit, "expectedQuantity");
  if (v.locationId !== item.locationId) await assertLocation(ctx.organizationId, v.locationId);
  await db.goodsReceiptItem.update({
    where: { id: itemId },
    data: { expectedQuantity: v.expectedQuantity, receivedQuantity: v.receivedQuantity, damagedQuantity: v.damagedQuantity, locationId: v.locationId, rejected: v.rejected, note: v.note },
  });
  return itemView((await loadRow(ctx.organizationId, id)).items.find((i) => i.id === itemId)!);
}

export async function removeReceiptItem(ctx: InventoryContext, id: string, itemId: string): Promise<void> {
  requirePermission(ctx, "receiving.process");
  await loadDraft(ctx, id);
  const d = await db.goodsReceiptItem.deleteMany({ where: { id: itemId, receiptId: id } });
  if (d.count === 0) throw new NotFoundError("Position nicht gefunden.");
}

export type PostReceiptResult = ReceiptView & { replayed: boolean; warnings: StockIssue[] };

/** Gelieferte Mengen je Bestellposition (einwandfrei + beschädigt, ohne Zurückweisungen) */
function orderLines(items: ReceiptRow["items"]): { purchaseOrderItemId: string; quantity: string }[] {
  return items
    .filter((i) => i.purchaseOrderItemId && !i.rejected)
    .map((i) => ({ purchaseOrderItemId: i.purchaseOrderItemId!, quantity: i.receivedQuantity.plus(i.damagedQuantity).toFixed(3) }))
    .filter((l) => Number(l.quantity) > 0);
}

/**
 * Bucht den Wareneingang. Wiederholte oder gleichzeitige Aufrufe buchen genau einmal: der
 * Statuswechsel DRAFT → POSTED sperrt den Beleg, die Bestandsbuchung ist zusätzlich über
 * den Idempotenzschlüssel "GR:<id>" eindeutig.
 */
export async function postReceipt(ctx: InventoryContext, id: string, clock: Clock = {}): Promise<PostReceiptResult> {
  requirePermission(ctx, "receiving.process");
  const now = clock.now ?? new Date();
  const r = await loadRow(ctx.organizationId, id);
  if (r.status === "POSTED") return { ...(await toView(r)), replayed: true, warnings: [] };
  if (r.status === "CANCELLED") throw new ConflictError("Der Wareneingang wurde verworfen und kann nicht gebucht werden.");
  const items = r.items.map(itemView);
  const lines = items
    .filter((i) => !i.rejected)
    .flatMap((i) => [
      { productId: i.productId, locationId: i.locationId, bucket: "UNRESTRICTED" as const, quantity: i.receivedQuantity },
      { productId: i.productId, locationId: i.locationId, bucket: "DAMAGED" as const, quantity: i.damagedQuantity },
    ])
    .filter((l) => new Decimal(l.quantity).gt(0));
  if (!lines.length) throw new ValidationError("Es wurden keine Mengen erfasst. Bitte Ware scannen oder Mengen eintragen.", { _form: ["Keine Mengen erfasst."] });
  const settings = await loadInventorySettings(ctx.organizationId);
  const actor = actorOf(ctx);

  const outcome = await db.$transaction(async (tx) => {
    // Beleg sperren; ein paralleler Aufruf wartet hier und findet danach den gebuchten Beleg vor
    const locked = await tx.goodsReceipt.updateMany({ where: { id, status: "DRAFT" }, data: { version: { increment: 1 } } });
    if (locked.count === 0) return null;
    const posting = await postStockTx(tx, {
      organizationId: ctx.organizationId,
      type: "GOODS_RECEIPT",
      idempotencyKey: `GR:${id}`,
      sourceType: "GoodsReceipt",
      sourceId: id,
      reason: `Lieferschein ${r.deliveryNoteNumber} (${r.number})`,
      lines,
      actor,
      now,
    });
    const productIds = [...new Set(items.filter((i) => !i.rejected && new Decimal(i.receivedQuantity).plus(i.damagedQuantity).gt(0)).map((i) => i.productId))];

    // Preisschilder: alle eingebuchten Artikel oder nur Artikel, die zum ersten Mal eingehen
    let labelIds: string[] = [];
    if (settings.receiptLabelMode === "ALL") labelIds = productIds;
    else if (settings.receiptLabelMode === "NEW_ITEMS") {
      const seen = await tx.stockMovement.findMany({ where: { organizationId: ctx.organizationId, productId: { in: productIds }, postingId: { not: posting.postingId } }, distinct: ["productId"], select: { productId: true } });
      const seenIds = new Set(seen.map((s) => s.productId));
      labelIds = productIds.filter((p) => !seenIds.has(p));
    }
    const labels = await enqueueReceiptLabels(tx, { organizationId: ctx.organizationId, receiptId: id, receiptNumber: r.number, storeId: r.location.warehouse.storeId, productIds: labelIds, actor, now });

    const differences = computeDifferences(items, r.purchaseOrderId ? "ORDER" : "DELIVERY_NOTE");
    for (const pid of labels.withoutPrice) {
      const i = items.find((x) => x.productId === pid)!;
      differences.push({ productId: pid, articleNumber: i.articleNumber, name: i.name, kind: "NO_LABEL", expected: i.expectedQuantity, received: i.receivedQuantity, damaged: i.damagedQuantity, quantity: "0.000", message: "Kein gültiger Verkaufspreis – kein Preisschild erzeugt. Bitte Preis anlegen." });
    }
    // Einräumaufträge für einwandfreie Ware
    const tasks = items.filter((i) => !i.rejected && new Decimal(i.receivedQuantity).gt(0));
    if (tasks.length) {
      await tx.putawayTask.createMany({ data: tasks.map((i) => ({ organizationId: ctx.organizationId, receiptId: id, productId: i.productId, locationId: i.locationId, quantity: i.receivedQuantity, createdAt: now })) });
    }
    await tx.goodsReceipt.update({
      where: { id },
      data: { status: "POSTED", postingId: posting.postingId, postedAt: now, postedByName: ctx.userName, differences: differences as unknown as Prisma.InputJsonValue, labelJobId: labels.jobId },
    });
    // Gelieferte Mengen in der Bestellung fortschreiben (Status: teilweise bzw. vollständig geliefert)
    if (r.purchaseOrderId) {
      await applyReceiptToOrderTx(tx, { organizationId: ctx.organizationId, orderId: r.purchaseOrderId, receiptNumber: r.number, lines: orderLines(r.items), sign: 1, actor });
      // Kundenbestellung: eingegangene Ware sofort für den Kundenauftrag reservieren
      const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: r.purchaseOrderId }, select: { customerOrderId: true } });
      if (po.customerOrderId) {
        await reserveFromReceiptTx(tx, {
          organizationId: ctx.organizationId,
          customerOrderId: po.customerOrderId,
          receiptId: id,
          receiptNumber: r.number,
          lines: items.filter((i) => !i.rejected && new Decimal(i.receivedQuantity).gt(0)).map((i) => ({ productId: i.productId, locationId: i.locationId, quantity: i.receivedQuantity })),
          actor,
          now,
        });
      }
    }
    await tx.auditLog.create({
      data: {
        organizationId: ctx.organizationId,
        entityType: "GoodsReceipt",
        entityId: id,
        action: "POST",
        changes: { postingId: posting.postingId, lines: lines.length, differences: differences.length, labelJobId: labels.jobId } as Prisma.InputJsonValue,
        userId: ctx.userId,
        userName: ctx.userName,
      },
    });
    return posting;
  }, TX_OPTIONS);

  const view = await toView(await loadRow(ctx.organizationId, id));
  if (!outcome) {
    if (view.status === "POSTED") return { ...view, replayed: true, warnings: [] };
    throw new ConflictError("Der Wareneingang wurde zwischenzeitlich verworfen.");
  }
  return { ...view, replayed: false, warnings: outcome.warnings };
}

/** Verwirft eine Erfassung oder storniert einen gebuchten Wareneingang per Gegenbuchung. */
export async function cancelReceipt(ctx: InventoryContext, id: string, input: unknown, clock: Clock = {}): Promise<ReceiptView> {
  requirePermission(ctx, "receiving.process");
  const now = clock.now ?? new Date();
  const v = parse(receiptCancelSchema, input);
  const r = await loadRow(ctx.organizationId, id);
  if (r.status === "CANCELLED") return toView(r);
  if (r.status === "DRAFT") {
    const u = await db.goodsReceipt.updateMany({ where: { id, status: "DRAFT" }, data: { status: "CANCELLED", cancelledAt: now, cancelledByName: ctx.userName, cancelReason: v.reason, version: { increment: 1 } } });
    if (u.count === 0) throw new ConflictError("Der Wareneingang wurde zwischenzeitlich gebucht. Bitte neu laden.");
    await db.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "GoodsReceipt", entityId: id, action: "DISCARD", changes: { reason: v.reason }, userId: ctx.userId, userName: ctx.userName } });
    return getReceipt(ctx, id);
  }
  requirePermission(ctx, "inventory.reverse");
  const original = await db.stockMovement.findMany({ where: { postingId: r.postingId! }, orderBy: { lineNo: "asc" } });
  await db.$transaction(async (tx) => {
    const locked = await tx.goodsReceipt.updateMany({ where: { id, status: "POSTED" }, data: { version: { increment: 1 } } });
    if (locked.count === 0) throw new ConflictError("Der Wareneingang wurde bereits storniert.");
    // Rücksendungen an den Lieferanten aus diesem Wareneingang verhindern das Storno
    const returns = await activeReturnsForReceipt(tx, id);
    if (returns.length) {
      throw new ConflictError(`Zu diesem Wareneingang gibt es Lieferantenretouren (${returns.map((x) => x.number).join(", ")}). Offene Rücksendungen bitte zuerst verwerfen; nach dem Versand ist kein Storno mehr möglich.`, { reason: "SUPPLIER_RETURNS", returns: returns.map((x) => x.number) });
    }
    // Für Kundenaufträge reservierte Ware aus diesem Wareneingang zuerst wieder freigeben
    await releaseFromReceiptTx(tx, { organizationId: ctx.organizationId, receiptId: id, receiptNumber: r.number, actor: actorOf(ctx), now });
    const rev = await postStockTx(tx, {
      organizationId: ctx.organizationId,
      type: "REVERSAL",
      idempotencyKey: `GR-STORNO:${id}`,
      sourceType: "GoodsReceipt",
      sourceId: id,
      reversalOfId: r.postingId,
      reason: v.reason,
      lines: original.map((m) => ({ productId: m.productId, locationId: m.locationId, bucket: m.bucket, quantity: new Decimal(m.quantity.toString()).neg() })),
      actor: actorOf(ctx),
      now,
    });
    await tx.putawayTask.updateMany({ where: { receiptId: id, status: "OPEN" }, data: { status: "DONE", doneAt: now, doneByName: `Storniert (${ctx.userName})` } });
    if (r.purchaseOrderId) {
      await applyReceiptToOrderTx(tx, { organizationId: ctx.organizationId, orderId: r.purchaseOrderId, receiptNumber: r.number, lines: orderLines(r.items), sign: -1, actor: actorOf(ctx) });
    }
    if (r.labelJobId) await tx.labelPrintJob.updateMany({ where: { id: r.labelJobId, status: "OPEN" }, data: { status: "CANCELLED", cancelledAt: now, cancelledByName: ctx.userName } });
    await tx.goodsReceipt.update({ where: { id }, data: { status: "CANCELLED", reversalPostingId: rev.postingId, cancelledAt: now, cancelledByName: ctx.userName, cancelReason: v.reason } });
    await tx.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "GoodsReceipt", entityId: id, action: "REVERSE", changes: { reason: v.reason, reversalPostingId: rev.postingId }, userId: ctx.userId, userName: ctx.userName } });
  }, TX_OPTIONS);
  return getReceipt(ctx, id);
}

// ─────────────────────────────────────────────────────────────
// Einräumaufträge
// ─────────────────────────────────────────────────────────────

export type PutawayView = { id: string; receiptId: string; receiptNumber: string; articleNumber: string; name: string; unit: string; locationCode: string; quantity: string; createdAt: string };

export async function listOpenPutaway(ctx: InventoryContext): Promise<PutawayView[]> {
  requirePermission(ctx, "receiving.process");
  const rows = await db.putawayTask.findMany({
    where: { organizationId: ctx.organizationId, status: "OPEN" },
    include: { receipt: true, product: { include: { baseUnit: true } }, location: true },
    orderBy: [{ location: { code: "asc" } }, { createdAt: "asc" }],
    take: 500,
  });
  return rows.map((t) => ({ id: t.id, receiptId: t.receiptId, receiptNumber: t.receipt.number, articleNumber: t.product.articleNumber, name: t.product.name, unit: t.product.baseUnit.code, locationCode: t.location.code, quantity: t.quantity.toFixed(3), createdAt: t.createdAt.toISOString() }));
}

export async function completePutaway(ctx: InventoryContext, taskId: string, clock: Clock = {}): Promise<void> {
  requirePermission(ctx, "receiving.process");
  if (!isUuid(taskId)) throw new NotFoundError("Einräumauftrag nicht gefunden.");
  const t = await db.putawayTask.findFirst({ where: { id: taskId, organizationId: ctx.organizationId } });
  if (!t) throw new NotFoundError("Einräumauftrag nicht gefunden.");
  if (t.status === "DONE") return;
  await db.putawayTask.updateMany({ where: { id: taskId, status: "OPEN" }, data: { status: "DONE", doneAt: clock.now ?? new Date(), doneByName: ctx.userName } });
}
