import Decimal from "decimal.js";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { ConflictError, NotFoundError, ValidationError } from "@/server/errors";
import { isUuid, parse, type Clock, type InventoryContext } from "@/modules/inventory/context";
import { addDays, berlinStart } from "@/modules/bi/service";
import { netPurchasePrice } from "./calc";
import { bonusProgress, isDuplicateTier, type BonusProgress } from "./conditions-calc";
import { berlinDay } from "./orders";
import { conditionCreateSchema, conditionEndSchema } from "./schema";

/**
 * Einkaufskonditionen (B-SUP-03): Staffelpreise und befristete Einkaufspreise je Artikel sowie
 * Jahresboni je Lieferant. Konditionen werden nicht geändert oder gelöscht, sondern beendet und neu
 * angelegt; jede Anlage und jedes Beenden steht im Audit Log.
 */

const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
const toDate = (s: string | null) => (s ? new Date(`${s}T00:00:00.000Z`) : null);

export type TierView = {
  id: string;
  productId: string;
  articleNumber: string;
  name: string;
  unit: string;
  minQuantity: string;
  netPrice: string;
  listNetPrice: string | null;
  validFrom: string | null;
  validTo: string | null;
  state: "ACTIVE" | "FUTURE" | "EXPIRED" | "ENDED";
  note: string | null;
  createdByName: string;
  createdAt: string;
  endedAt: string | null;
  endedByName: string | null;
  endReason: string | null;
};
export type BonusView = Omit<TierView, "productId" | "articleNumber" | "name" | "unit" | "minQuantity" | "netPrice" | "listNetPrice"> & { thresholdAmount: string; percent: string };
export type SupplierConditions = {
  supplierId: string;
  today: string;
  tiers: TierView[];
  bonuses: BonusView[];
  /** Bonusstand je Zeitraum (nur mit purchase.read, sonst leer) */
  bonusProgress: BonusProgress[];
  /** Artikel des Lieferanten für das Formular */
  products: { id: string; label: string; unit: string; listNetPrice: string | null }[];
};

const stateOf = (c: { isActive: boolean; validFrom: Date | null; validTo: Date | null }, today: string): TierView["state"] => {
  if (!c.isActive) return "ENDED";
  if (c.validFrom && day(c.validFrom)! > today) return "FUTURE";
  if (c.validTo && day(c.validTo)! < today) return "EXPIRED";
  return "ACTIVE";
};

/**
 * Bezugsvolumen netto eines Lieferanten im Zeitraum: gebuchte Wareneingänge zu Bestellpreisen
 * (einwandfrei + beschädigt, ohne Zurückweisungen) abzüglich versandter Lieferantenretouren (A47).
 */
export async function purchaseVolume(organizationId: string, supplierId: string, from: string, to: string): Promise<string> {
  const start = berlinStart(from);
  const end = berlinStart(addDays(to, 1));
  const [received, returned] = await Promise.all([
    db.goodsReceiptItem.findMany({
      where: { rejected: false, purchaseOrderItemId: { not: null }, receipt: { organizationId, supplierId, status: "POSTED", postedAt: { gte: start, lt: end } } },
      select: { receivedQuantity: true, damagedQuantity: true, purchaseOrderItem: { select: { unitPrice: true } } },
    }),
    db.supplierReturnItem.findMany({
      where: { return: { organizationId, supplierId, status: { in: ["SHIPPED", "CREDITED"] }, shippedAt: { gte: start, lt: end } } },
      select: { quantity: true, unitPrice: true },
    }),
  ]);
  let sum = new Decimal(0);
  for (const r of received) sum = sum.plus(new Decimal(r.receivedQuantity.toString()).plus(r.damagedQuantity.toString()).times(r.purchaseOrderItem!.unitPrice.toString()));
  for (const r of returned) sum = sum.minus(new Decimal(r.quantity.toString()).times(r.unitPrice.toString()));
  return Decimal.max(sum, 0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

async function loadSupplier(organizationId: string, supplierId: string) {
  const s = isUuid(supplierId) ? await db.supplier.findFirst({ where: { id: supplierId, organizationId } }) : null;
  if (!s) throw new NotFoundError("Lieferant nicht gefunden.");
  return s;
}

export async function getConditions(ctx: InventoryContext, supplierId: string, clock: Clock = {}): Promise<SupplierConditions> {
  requirePermission(ctx, "supplier.read");
  await loadSupplier(ctx.organizationId, supplierId);
  const today = berlinDay(clock.now ?? new Date());
  const [rows, links] = await Promise.all([
    db.supplierCondition.findMany({
      where: { organizationId: ctx.organizationId, supplierId },
      include: { product: { include: { baseUnit: true } } },
      orderBy: [{ isActive: "desc" }, { createdAt: "desc" }],
    }),
    db.supplierProduct.findMany({ where: { supplierId, isActive: true }, include: { product: { include: { baseUnit: true } } }, orderBy: { product: { articleNumber: "asc" } } }),
  ]);
  const listNet = new Map(links.map((l) => [l.productId, l.listPurchasePrice ? netPurchasePrice(l.listPurchasePrice.toString(), l.discountPercent?.toString() ?? null) : null]));
  const base = (c: (typeof rows)[number]) => ({
    id: c.id,
    validFrom: day(c.validFrom),
    validTo: day(c.validTo),
    state: stateOf(c, today),
    note: c.note,
    createdByName: c.createdByName,
    createdAt: c.createdAt.toISOString(),
    endedAt: c.endedAt?.toISOString() ?? null,
    endedByName: c.endedByName,
    endReason: c.endReason,
  });
  const tiers: TierView[] = rows
    .filter((c) => c.kind === "TIER_PRICE")
    .map((c) => ({
      ...base(c),
      productId: c.productId!,
      articleNumber: c.product!.articleNumber,
      name: c.product!.name,
      unit: c.product!.baseUnit.code,
      minQuantity: c.minQuantity!.toFixed(3),
      netPrice: c.netPrice!.toFixed(4),
      listNetPrice: listNet.get(c.productId!) ?? null,
    }))
    .sort((a, b) => Number(a.state === "ENDED") - Number(b.state === "ENDED") || a.articleNumber.localeCompare(b.articleNumber, "de", { numeric: true }) || new Decimal(a.minQuantity).cmp(b.minQuantity) || (a.validFrom ?? "").localeCompare(b.validFrom ?? ""));
  const bonusRows = rows.filter((c) => c.kind === "BONUS");
  const bonuses: BonusView[] = bonusRows
    .map((c) => ({ ...base(c), thresholdAmount: c.thresholdAmount!.toFixed(2), percent: c.percent!.toFixed(2) }))
    .sort((a, b) => Number(a.state === "ENDED") - Number(b.state === "ENDED") || (b.validFrom ?? "").localeCompare(a.validFrom ?? "") || new Decimal(a.thresholdAmount).cmp(b.thresholdAmount));

  let progress: BonusProgress[] = [];
  if (ctx.permissions.has("purchase.read")) {
    const active = bonusRows.filter((c) => c.isActive).map((c) => ({ id: c.id, thresholdAmount: c.thresholdAmount!.toString(), percent: c.percent!.toString(), validFrom: day(c.validFrom)!, validTo: day(c.validTo)! }));
    const volumes = new Map<string, string>();
    for (const b of active) {
      const to = b.validTo < today ? b.validTo : today;
      const k = `${b.validFrom}|${to}`;
      if (!volumes.has(k)) volumes.set(k, b.validFrom > today ? "0.00" : await purchaseVolume(ctx.organizationId, supplierId, b.validFrom, to));
    }
    progress = bonusProgress(active, (from, to) => volumes.get(`${from}|${to}`) ?? "0.00", today);
  }
  return {
    supplierId,
    today,
    tiers,
    bonuses,
    bonusProgress: progress,
    products: links.map((l) => ({ id: l.productId, label: `${l.product.articleNumber} ${l.product.name}`, unit: l.product.baseUnit.code, listNetPrice: listNet.get(l.productId) ?? null })),
  };
}

export async function createCondition(ctx: InventoryContext, supplierId: string, input: unknown, clock: Clock = {}): Promise<SupplierConditions> {
  requirePermission(ctx, "supplier.manage");
  const v = parse(conditionCreateSchema, input);
  const s = await loadSupplier(ctx.organizationId, supplierId);
  const now = clock.now ?? new Date();
  const data: Prisma.SupplierConditionUncheckedCreateInput = {
    organizationId: ctx.organizationId,
    supplierId: s.id,
    kind: v.kind,
    validFrom: toDate(v.validFrom),
    validTo: toDate(v.validTo),
    note: v.note,
    createdById: ctx.userId,
    createdByName: ctx.userName,
    createdAt: now,
  };
  if (v.kind === "TIER_PRICE") {
    const link = await db.supplierProduct.findFirst({ where: { supplierId, productId: v.productId, product: { organizationId: ctx.organizationId } } });
    if (!link) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { productId: ["Der Artikel ist diesem Lieferanten im Artikelstamm nicht zugeordnet."] });
    Object.assign(data, { productId: v.productId, minQuantity: v.minQuantity, netPrice: v.netPrice });
  } else {
    Object.assign(data, { thresholdAmount: v.thresholdAmount, percent: v.percent });
  }
  await db.$transaction(async (tx) => {
    // Gleiche Staffel bzw. gleiche Bonusschwelle im gleichen Zeitraum nur einmal aktiv
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`supplier-conditions:${supplierId}`}))`;
    const same = await tx.supplierCondition.findMany({ where: { supplierId, kind: v.kind, isActive: true, ...(v.kind === "TIER_PRICE" ? { productId: v.productId } : {}) } });
    const clash = same.find((c) =>
      v.kind === "TIER_PRICE"
        ? isDuplicateTier({ minQuantity: c.minQuantity!.toString(), validFrom: day(c.validFrom), validTo: day(c.validTo) }, { minQuantity: v.minQuantity, validFrom: v.validFrom, validTo: v.validTo })
        : day(c.validFrom) === v.validFrom && day(c.validTo) === v.validTo && new Decimal(c.thresholdAmount!.toString()).eq(v.thresholdAmount),
    );
    if (clash) {
      throw new ConflictError(
        v.kind === "TIER_PRICE"
          ? "Für diesen Artikel gibt es bereits eine aktive Staffel ab dieser Menge im gleichen Zeitraum. Bitte die bestehende beenden."
          : "Für diesen Zeitraum gibt es bereits eine aktive Bonusstufe mit dieser Schwelle. Bitte die bestehende beenden.",
        { reason: "DUPLICATE_CONDITION", conditionId: clash.id },
      );
    }
    const c = await tx.supplierCondition.create({ data });
    const { kind, ...rest } = v;
    await tx.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "SupplierCondition", entityId: c.id, action: "CREATE", changes: { supplierId, kind, ...rest } as unknown as Prisma.InputJsonValue, userId: ctx.userId, userName: ctx.userName } });
  });
  return getConditions(ctx, supplierId, clock);
}

export async function endCondition(ctx: InventoryContext, supplierId: string, conditionId: string, input: unknown, clock: Clock = {}): Promise<SupplierConditions> {
  requirePermission(ctx, "supplier.manage");
  const v = parse(conditionEndSchema, input);
  await loadSupplier(ctx.organizationId, supplierId);
  const c = isUuid(conditionId) ? await db.supplierCondition.findFirst({ where: { id: conditionId, supplierId, organizationId: ctx.organizationId } }) : null;
  if (!c) throw new NotFoundError("Kondition nicht gefunden.");
  const now = clock.now ?? new Date();
  await db.$transaction(async (tx) => {
    const u = await tx.supplierCondition.updateMany({ where: { id: c.id, isActive: true }, data: { isActive: false, endedAt: now, endedByName: ctx.userName, endReason: v.reason } });
    if (u.count === 0) throw new ConflictError("Die Kondition ist bereits beendet.", { reason: "ALREADY_ENDED" });
    await tx.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "SupplierCondition", entityId: c.id, action: "END", changes: { supplierId, reason: v.reason } as Prisma.InputJsonValue, userId: ctx.userId, userName: ctx.userName } });
  });
  return getConditions(ctx, supplierId, clock);
}
