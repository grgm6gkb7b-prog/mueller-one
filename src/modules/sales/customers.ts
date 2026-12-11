import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { ConflictError, NotFoundError } from "@/server/errors";
import { isUuid, parse, type InventoryContext } from "@/modules/inventory/context";
import { nextNumber } from "@/modules/inventory/numbers";
import { ACTIVE_STATUSES, EDITABLE_STATUSES } from "./labels";
import { customerFieldsSchema, customerListQuerySchema, customerUpdateSchema, type CustomerFields, type CustomerOrderStatus } from "./schema";

/**
 * Customer Center: Privat- und Gewerbekunden mit Kontakt und Anschrift. Die Kundennummer wird
 * fortlaufend vergeben (KD-00001). Kunden werden nicht gelöscht, sondern deaktiviert (Trigger);
 * mit offenen Angeboten oder Aufträgen ist das nicht möglich. Jede Änderung steht feldweise im Audit Log.
 *
 * Datenschutz: Es werden nur Daten erfasst, die für Angebot, Auftrag und Abholung nötig sind.
 * Ein Lösch- bzw. Anonymisierungskonzept ist Teil der offenen Entscheidung E10.
 */

export type CustomerSummary = {
  id: string;
  customerNumber: string;
  type: CustomerFields["type"];
  name: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  isActive: boolean;
  openOrders: number;
};

export type CustomerDetail = CustomerFields & {
  id: string;
  customerNumber: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  orders: { id: string; number: string; status: CustomerOrderStatus; createdAt: string; customerReference: string | null }[];
  history: { id: string; action: string; changes: Record<string, unknown>; userName: string | null; createdAt: string }[];
};

const OPEN_STATUSES: CustomerOrderStatus[] = [...EDITABLE_STATUSES, ...ACTIVE_STATUSES];

export async function listCustomers(ctx: InventoryContext, rawQuery: unknown = {}): Promise<CustomerSummary[]> {
  requirePermission(ctx, "customer.read");
  const q = parse(customerListQuerySchema, rawQuery);
  const term = q.q;
  const rows = await db.customer.findMany({
    where: {
      organizationId: ctx.organizationId,
      ...(q.status === "ALL" ? {} : { isActive: q.status === "ACTIVE" }),
      ...(term
        ? {
            OR: [
              { name: { contains: term, mode: "insensitive" } },
              { customerNumber: { contains: term, mode: "insensitive" } },
              { contactPerson: { contains: term, mode: "insensitive" } },
              { city: { contains: term, mode: "insensitive" } },
              { email: { contains: term, mode: "insensitive" } },
              { phone: { contains: term.replace(/\s/g, "") } },
            ],
          }
        : {}),
    },
    include: { _count: { select: { orders: { where: { status: { in: OPEN_STATUSES } } } } } },
    orderBy: { name: "asc" },
    take: q.limit,
  });
  return rows.map((c) => ({ id: c.id, customerNumber: c.customerNumber, type: c.type, name: c.name, contactPerson: c.contactPerson, phone: c.phone, email: c.email, city: c.city, isActive: c.isActive, openOrders: c._count.orders }));
}

function fieldsOf(c: Prisma.CustomerGetPayload<object>): CustomerFields {
  return { type: c.type, name: c.name, contactPerson: c.contactPerson, email: c.email, phone: c.phone, street: c.street, postalCode: c.postalCode, city: c.city, country: c.country, vatId: c.vatId, note: c.note, isActive: c.isActive };
}

export async function getCustomer(ctx: InventoryContext, id: string): Promise<CustomerDetail> {
  requirePermission(ctx, "customer.read");
  if (!isUuid(id)) throw new NotFoundError("Kunde nicht gefunden.");
  const c = await db.customer.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { orders: { orderBy: { createdAt: "desc" }, take: 30 } } });
  if (!c) throw new NotFoundError("Kunde nicht gefunden.");
  const history = await db.auditLog.findMany({ where: { organizationId: ctx.organizationId, entityType: "Customer", entityId: id }, orderBy: { createdAt: "desc" }, take: 50 });
  return {
    ...fieldsOf(c),
    id: c.id,
    customerNumber: c.customerNumber,
    version: c.version,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    orders: ctx.permissions.has("order.read") ? c.orders.map((o) => ({ id: o.id, number: o.number, status: o.status, createdAt: o.createdAt.toISOString(), customerReference: o.customerReference })) : [],
    history: history.map((h) => ({ id: h.id, action: h.action, changes: h.changes as Record<string, unknown>, userName: h.userName, createdAt: h.createdAt.toISOString() })),
  };
}

function diff(before: CustomerFields, after: CustomerFields) {
  const changes: Record<string, { old: unknown; new: unknown }> = {};
  for (const k of Object.keys(after) as (keyof CustomerFields)[]) {
    const a = before[k] ?? null;
    const b = after[k] ?? null;
    if (a !== b) changes[k] = { old: a, new: b };
  }
  return changes;
}

export async function createCustomer(ctx: InventoryContext, input: unknown): Promise<CustomerDetail> {
  requirePermission(ctx, "customer.manage");
  const v = parse(customerFieldsSchema, input);
  const id = await db.$transaction(async (tx) => {
    const n = await nextNumber(tx, ctx.organizationId, "KD");
    const customerNumber = `KD-${String(n).padStart(5, "0")}`;
    const c = await tx.customer.create({ data: { organizationId: ctx.organizationId, customerNumber, ...v } });
    await tx.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "Customer", entityId: c.id, action: "CREATE", changes: { customerNumber, ...v } as unknown as Prisma.InputJsonValue, userId: ctx.userId, userName: ctx.userName } });
    return c.id;
  });
  return getCustomer(ctx, id);
}

export async function updateCustomer(ctx: InventoryContext, id: string, input: unknown): Promise<CustomerDetail> {
  requirePermission(ctx, "customer.manage");
  const { version, ...v } = parse(customerUpdateSchema, input);
  if (!isUuid(id)) throw new NotFoundError("Kunde nicht gefunden.");
  const before = await db.customer.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!before) throw new NotFoundError("Kunde nicht gefunden.");
  const changes = diff(fieldsOf(before), v);
  if (Object.keys(changes).length === 0) return getCustomer(ctx, id);
  if (v.isActive === false && before.isActive) {
    const open = await db.customerOrder.count({ where: { customerId: id, status: { in: OPEN_STATUSES } } });
    if (open) throw new ConflictError(`Der Kunde hat noch ${open} offene(s) Angebot(e) bzw. Auftrag/Aufträge. Bitte zuerst abschließen oder stornieren.`, { reason: "OPEN_ORDERS" });
  }
  await db.$transaction(async (tx) => {
    const u = await tx.customer.updateMany({ where: { id, organizationId: ctx.organizationId, version }, data: { ...v, version: { increment: 1 } } });
    if (u.count === 0) throw new ConflictError("Der Kunde wurde zwischenzeitlich geändert. Bitte neu laden.", { reason: "STALE_VERSION" });
    await tx.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "Customer", entityId: id, action: "UPDATE", changes: changes as Prisma.InputJsonValue, userId: ctx.userId, userName: ctx.userName } });
  });
  return getCustomer(ctx, id);
}
