import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { ConflictError, NotFoundError, ValidationError } from "@/server/errors";
import { isUuid, parse, type InventoryContext } from "@/modules/inventory/context";
import { netPurchasePrice } from "./calc";
import { supplierFieldsSchema, supplierListQuerySchema, supplierUpdateSchema, type SupplierFields } from "./schema";
import { INCOMING_STATUSES } from "./labels";

/**
 * Supplier Center: Lieferantenstamm mit Kontakt, Bestellkonditionen (Mindestbestellwert,
 * frachtfrei ab, Lieferzeit) und Zahlungsbedingungen. Lieferanten werden nicht gelöscht,
 * sondern deaktiviert. Jede Änderung steht feldweise im Audit Log.
 */

export type SupplierSummary = {
  id: string;
  supplierNumber: string;
  name: string;
  city: string | null;
  isActive: boolean;
  articleCount: number;
  openOrders: number;
  leadTimeDays: number | null;
  minOrderValue: string | null;
};

export type SupplierDetail = SupplierFields & {
  id: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  articles: { productId: string; articleNumber: string; name: string; status: string; supplierArticleNumber: string | null; isPreferred: boolean; netPrice: string | null; unit: string; minOrderQuantity: string | null; leadTimeDays: number | null; isActive: boolean }[];
  orders: { id: string; number: string; status: string; createdAt: string; expectedDeliveryDate: string | null }[];
  history: { id: string; action: string; changes: Record<string, unknown>; userName: string | null; createdAt: string }[];
};

const dec = (v: Prisma.Decimal | null) => (v === null ? null : v.toString());

export async function listSuppliers(ctx: InventoryContext, rawQuery: unknown = {}): Promise<SupplierSummary[]> {
  requirePermission(ctx, "supplier.read");
  const q = parse(supplierListQuerySchema, rawQuery);
  const rows = await db.supplier.findMany({
    where: {
      organizationId: ctx.organizationId,
      ...(q.status === "ALL" ? {} : { isActive: q.status === "ACTIVE" }),
      ...(q.q ? { OR: [{ name: { contains: q.q, mode: "insensitive" } }, { supplierNumber: { contains: q.q, mode: "insensitive" } }, { city: { contains: q.q, mode: "insensitive" } }] } : {}),
    },
    include: { _count: { select: { products: { where: { isActive: true } }, purchaseOrders: { where: { status: { in: [...INCOMING_STATUSES, "DRAFT", "PENDING_APPROVAL"] } } } } } },
    orderBy: { name: "asc" },
    take: 500,
  });
  return rows.map((s) => ({
    id: s.id,
    supplierNumber: s.supplierNumber,
    name: s.name,
    city: s.city,
    isActive: s.isActive,
    articleCount: s._count.products,
    openOrders: s._count.purchaseOrders,
    leadTimeDays: s.leadTimeDays,
    minOrderValue: dec(s.minOrderValue),
  }));
}

function fieldsOf(s: Prisma.SupplierGetPayload<object>): SupplierFields {
  return {
    supplierNumber: s.supplierNumber,
    name: s.name,
    contactPerson: s.contactPerson,
    email: s.email,
    orderEmail: s.orderEmail,
    phone: s.phone,
    street: s.street,
    postalCode: s.postalCode,
    city: s.city,
    country: s.country,
    gln: s.gln,
    customerNumber: s.customerNumber,
    minOrderValue: dec(s.minOrderValue),
    freeFreightFrom: dec(s.freeFreightFrom),
    leadTimeDays: s.leadTimeDays,
    paymentTerms: s.paymentTerms,
    note: s.note,
    isActive: s.isActive,
  };
}

export async function getSupplier(ctx: InventoryContext, id: string): Promise<SupplierDetail> {
  requirePermission(ctx, "supplier.read");
  if (!isUuid(id)) throw new NotFoundError("Lieferant nicht gefunden.");
  const s = await db.supplier.findFirst({
    where: { id, organizationId: ctx.organizationId },
    include: {
      products: { include: { product: { include: { baseUnit: true } } }, orderBy: { product: { articleNumber: "asc" } } },
      purchaseOrders: { orderBy: { createdAt: "desc" }, take: 20 },
    },
  });
  if (!s) throw new NotFoundError("Lieferant nicht gefunden.");
  const history = await db.auditLog.findMany({ where: { organizationId: ctx.organizationId, entityType: "Supplier", entityId: id }, orderBy: { createdAt: "desc" }, take: 50 });
  const canSeeOrders = ctx.permissions.has("purchase.read");
  return {
    ...fieldsOf(s),
    id: s.id,
    version: s.version,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
    articles: s.products.map((sp) => ({
      productId: sp.productId,
      articleNumber: sp.product.articleNumber,
      name: sp.product.name,
      status: sp.product.status,
      supplierArticleNumber: sp.supplierArticleNumber,
      isPreferred: sp.isPreferred,
      netPrice: sp.listPurchasePrice ? netPurchasePrice(sp.listPurchasePrice.toString(), dec(sp.discountPercent)) : null,
      unit: sp.product.baseUnit.code,
      minOrderQuantity: sp.minOrderQuantity?.toFixed(3) ?? null,
      leadTimeDays: sp.leadTimeDays,
      isActive: sp.isActive,
    })),
    orders: canSeeOrders
      ? s.purchaseOrders.map((o) => ({ id: o.id, number: o.number, status: o.status, createdAt: o.createdAt.toISOString(), expectedDeliveryDate: o.expectedDeliveryDate?.toISOString().slice(0, 10) ?? null }))
      : [],
    history: history.map((h) => ({ id: h.id, action: h.action, changes: h.changes as Record<string, unknown>, userName: h.userName, createdAt: h.createdAt.toISOString() })),
  };
}

function toData(v: SupplierFields) {
  return { ...v };
}

function diff(before: SupplierFields, after: SupplierFields) {
  const changes: Record<string, { old: unknown; new: unknown }> = {};
  for (const k of Object.keys(after) as (keyof SupplierFields)[]) {
    const a = before[k] ?? null;
    const b = after[k] ?? null;
    const same = typeof a === "string" && typeof b === "string" && /^-?\d+(\.\d+)?$/.test(a) && /^-?\d+(\.\d+)?$/.test(b) ? Number(a) === Number(b) : a === b;
    if (!same) changes[k] = { old: a, new: b };
  }
  return changes;
}

async function assertUniqueNumber(organizationId: string, supplierNumber: string, exceptId?: string) {
  const other = await db.supplier.findFirst({ where: { organizationId, supplierNumber: { equals: supplierNumber, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) } });
  if (other) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { supplierNumber: [`Die Lieferantennummer ist bereits vergeben (${other.name}).`] });
}

export async function createSupplier(ctx: InventoryContext, input: unknown): Promise<SupplierDetail> {
  requirePermission(ctx, "supplier.manage");
  const v = parse(supplierFieldsSchema, input);
  await assertUniqueNumber(ctx.organizationId, v.supplierNumber);
  let id: string;
  try {
    id = await db.$transaction(async (tx) => {
      const s = await tx.supplier.create({ data: { organizationId: ctx.organizationId, ...toData(v) } });
      await tx.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "Supplier", entityId: s.id, action: "CREATE", changes: v as unknown as Prisma.InputJsonValue, userId: ctx.userId, userName: ctx.userName } });
      return s.id;
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { supplierNumber: ["Die Lieferantennummer ist bereits vergeben."] });
    }
    throw e;
  }
  return getSupplier(ctx, id);
}

export async function updateSupplier(ctx: InventoryContext, id: string, input: unknown): Promise<SupplierDetail> {
  requirePermission(ctx, "supplier.manage");
  const { version, ...v } = parse(supplierUpdateSchema, input);
  if (!isUuid(id)) throw new NotFoundError("Lieferant nicht gefunden.");
  const before = await db.supplier.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!before) throw new NotFoundError("Lieferant nicht gefunden.");
  if (v.supplierNumber.toLowerCase() !== before.supplierNumber.toLowerCase()) await assertUniqueNumber(ctx.organizationId, v.supplierNumber, id);
  const changes = diff(fieldsOf(before), v);
  if (Object.keys(changes).length === 0) return getSupplier(ctx, id);
  if (v.isActive === false && before.isActive) {
    const open = await db.purchaseOrder.count({ where: { supplierId: id, status: { in: ["DRAFT", "PENDING_APPROVAL", ...INCOMING_STATUSES] } } });
    if (open) throw new ConflictError(`Der Lieferant hat noch ${open} offene Bestellung(en). Bitte zuerst abschließen oder stornieren.`, { reason: "OPEN_ORDERS" });
  }
  await db.$transaction(async (tx) => {
    const u = await tx.supplier.updateMany({ where: { id, version }, data: { ...toData(v), version: { increment: 1 } } });
    if (u.count === 0) throw new ConflictError("Der Lieferant wurde zwischenzeitlich geändert. Bitte neu laden.", { reason: "STALE_VERSION" });
    await tx.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "Supplier", entityId: id, action: "UPDATE", changes: changes as Prisma.InputJsonValue, userId: ctx.userId, userName: ctx.userName } });
  });
  return getSupplier(ctx, id);
}

/** Lieferantenauswahl für Formulare */
export async function supplierOptions(organizationId: string, opts: { includeInactive?: boolean } = {}) {
  const rows = await db.supplier.findMany({ where: { organizationId, ...(opts.includeInactive ? {} : { isActive: true }) }, orderBy: { name: "asc" }, select: { id: true, supplierNumber: true, name: true } });
  return rows.map((s) => ({ id: s.id, label: `${s.supplierNumber} · ${s.name}` }));
}
