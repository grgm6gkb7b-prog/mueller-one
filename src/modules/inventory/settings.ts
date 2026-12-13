import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { ConflictError, NotFoundError, ValidationError } from "@/server/errors";
import { isUuid, parse, type InventoryContext } from "./context";
import { generateLocationCodes } from "./location-series";
import { inventorySettingsSchema, locationSeriesSchema, locationUpdateSchema, storeUpdateSchema, structureCreateSchema, warehouseUpdateSchema } from "./schema";

/** Bestandsregeln und Lagerstruktur (Markt → Lager → Lagerplatz) */

export type InventorySettingsValues = {
  negativeStockPolicy: "ALLOW" | "WARN" | "BLOCK";
  receiptLabelMode: "NONE" | "NEW_ITEMS" | "ALL";
  auditApprovalThreshold: string;
  defaultReceivingLocationId: string | null;
};

export async function loadInventorySettings(organizationId: string, client: Prisma.TransactionClient | typeof db = db): Promise<InventorySettingsValues> {
  const s = await client.inventorySettings.findUnique({ where: { organizationId } });
  return {
    negativeStockPolicy: s?.negativeStockPolicy ?? "WARN",
    receiptLabelMode: s?.receiptLabelMode ?? "NEW_ITEMS",
    auditApprovalThreshold: s ? s.auditApprovalThreshold.toFixed(2) : "500.00",
    defaultReceivingLocationId: s?.defaultReceivingLocationId ?? null,
  };
}

export async function getInventorySettings(ctx: InventoryContext): Promise<InventorySettingsValues> {
  requirePermission(ctx, "inventory.read");
  return loadInventorySettings(ctx.organizationId);
}

export async function updateInventorySettings(ctx: InventoryContext, input: unknown): Promise<InventorySettingsValues> {
  requirePermission(ctx, "inventory.settings");
  const v = parse(inventorySettingsSchema, input);
  if (v.defaultReceivingLocationId) {
    const loc = await db.warehouseLocation.findFirst({ where: { id: v.defaultReceivingLocationId, isActive: true, warehouse: { store: { organizationId: ctx.organizationId } } } });
    if (!loc) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { defaultReceivingLocationId: ["Lagerplatz existiert nicht oder ist deaktiviert."] });
  }
  const before = await loadInventorySettings(ctx.organizationId);
  await db.$transaction(async (tx) => {
    const data = {
      negativeStockPolicy: v.negativeStockPolicy,
      receiptLabelMode: v.receiptLabelMode,
      auditApprovalThreshold: v.auditApprovalThreshold,
      defaultReceivingLocationId: v.defaultReceivingLocationId,
      updatedById: ctx.userId,
    };
    await tx.inventorySettings.upsert({ where: { organizationId: ctx.organizationId }, create: { organizationId: ctx.organizationId, ...data }, update: data });
    const after = await loadInventorySettings(ctx.organizationId, tx);
    const changes: Record<string, { old: unknown; new: unknown }> = {};
    for (const k of Object.keys(after) as (keyof InventorySettingsValues)[]) if (before[k] !== after[k]) changes[k] = { old: before[k], new: after[k] };
    await tx.auditLog.create({
      data: { organizationId: ctx.organizationId, entityType: "InventorySettings", entityId: ctx.organizationId, action: "UPDATE", changes: changes as Prisma.InputJsonValue, userId: ctx.userId, userName: ctx.userName },
    });
  });
  return loadInventorySettings(ctx.organizationId);
}

// ─────────────────────────────────────────────────────────────
// Lagerstruktur
// ─────────────────────────────────────────────────────────────

export type LocationOption = { id: string; code: string; label: string; zone: string | null; warehouseId: string; warehouseLabel: string; storeId: string; isActive: boolean };

/** Alle Lagerplätze der Organisation als Auswahlliste (ohne Rechteprüfung – nur für Services und Seiten nach Prüfung). */
export async function loadLocationOptions(organizationId: string, opts: { includeInactive?: boolean } = {}): Promise<LocationOption[]> {
  const rows = await db.warehouseLocation.findMany({
    where: { warehouse: { store: { organizationId } }, ...(opts.includeInactive ? {} : { isActive: true, warehouse: { isActive: true, store: { organizationId, isActive: true } } }) },
    include: { warehouse: { include: { store: true } } },
    orderBy: [{ warehouse: { store: { code: "asc" } } }, { warehouse: { code: "asc" } }, { code: "asc" }],
  });
  return rows.map((l) => ({
    id: l.id,
    code: l.code,
    label: `${l.warehouse.store.code} · ${l.warehouse.code} · ${l.code}${l.zone ? ` (${l.zone})` : ""}`,
    zone: l.zone,
    warehouseId: l.warehouseId,
    warehouseLabel: `${l.warehouse.store.code} · ${l.warehouse.name}`,
    storeId: l.warehouse.storeId,
    isActive: l.isActive,
  }));
}

export type StructureTree = {
  stores: {
    id: string;
    code: string;
    name: string;
    street: string | null;
    postalCode: string | null;
    city: string | null;
    country: string;
    isActive: boolean;
    warehouses: { id: string; code: string; name: string; isActive: boolean; locations: { id: string; code: string; zone: string | null; description: string | null; isActive: boolean; stockLines: number }[] }[];
  }[];
};

export async function getStructure(ctx: InventoryContext): Promise<StructureTree> {
  requirePermission(ctx, "inventory.read");
  const stores = await db.store.findMany({
    where: { organizationId: ctx.organizationId },
    orderBy: { code: "asc" },
    include: { warehouses: { orderBy: { code: "asc" }, include: { locations: { orderBy: { code: "asc" }, include: { _count: { select: { stockBalances: { where: { quantity: { not: 0 } } } } } } } } } },
  });
  return {
    stores: stores.map((s) => ({
      id: s.id,
      code: s.code,
      name: s.name,
      street: s.street,
      postalCode: s.postalCode,
      city: s.city,
      country: s.country,
      isActive: s.isActive,
      warehouses: s.warehouses.map((w) => ({
        id: w.id,
        code: w.code,
        name: w.name,
        isActive: w.isActive,
        locations: w.locations.map((l) => ({ id: l.id, code: l.code, zone: l.zone, description: l.description, isActive: l.isActive, stockLines: l._count.stockBalances })),
      })),
    })),
  };
}

export async function createStructure(ctx: InventoryContext, input: unknown): Promise<{ id: string }> {
  requirePermission(ctx, "inventory.settings");
  const v = parse(structureCreateSchema, input);
  const dup = (msg: string) => new ValidationError("Bitte prüfen Sie die markierten Felder.", { code: [msg] });
  const created = await db.$transaction(async (tx) => {
    let id: string;
    if (v.kind === "STORE") {
      if (await tx.store.findFirst({ where: { organizationId: ctx.organizationId, code: v.code } })) throw dup("Ein Markt mit diesem Kürzel existiert bereits.");
      id = (await tx.store.create({ data: { organizationId: ctx.organizationId, code: v.code, name: v.name, city: v.city } })).id;
    } else if (v.kind === "WAREHOUSE") {
      const store = await tx.store.findFirst({ where: { id: v.storeId, organizationId: ctx.organizationId } });
      if (!store) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { storeId: ["Markt existiert nicht."] });
      if (await tx.warehouse.findFirst({ where: { storeId: store.id, code: v.code } })) throw dup("Ein Lager mit diesem Kürzel existiert in diesem Markt bereits.");
      id = (await tx.warehouse.create({ data: { storeId: store.id, code: v.code, name: v.name } })).id;
    } else {
      const wh = await tx.warehouse.findFirst({ where: { id: v.warehouseId, store: { organizationId: ctx.organizationId } } });
      if (!wh) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { warehouseId: ["Lager existiert nicht."] });
      if (await tx.warehouseLocation.findFirst({ where: { warehouseId: wh.id, code: v.code } })) throw dup("Diesen Lagerplatz gibt es in diesem Lager bereits.");
      id = (await tx.warehouseLocation.create({ data: { warehouseId: wh.id, code: v.code, zone: v.zone, description: v.description } })).id;
    }
    await tx.auditLog.create({
      data: { organizationId: ctx.organizationId, entityType: v.kind === "STORE" ? "Store" : v.kind === "WAREHOUSE" ? "Warehouse" : "WarehouseLocation", entityId: id, action: "CREATE", changes: v as unknown as Prisma.InputJsonValue, userId: ctx.userId, userName: ctx.userName },
    });
    return id;
  });
  return { id: created };
}

export async function updateLocation(ctx: InventoryContext, id: string, input: unknown): Promise<void> {
  requirePermission(ctx, "inventory.settings");
  const v = parse(locationUpdateSchema, input);
  if (!isUuid(id)) throw new NotFoundError("Lagerplatz nicht gefunden.");
  const loc = await db.warehouseLocation.findFirst({ where: { id, warehouse: { store: { organizationId: ctx.organizationId } } } });
  if (!loc) throw new NotFoundError("Lagerplatz nicht gefunden.");
  if (!v.isActive && loc.isActive) {
    const stock = await db.stockBalance.count({ where: { locationId: id, quantity: { not: 0 } } });
    if (stock > 0) throw new ValidationError("Der Lagerplatz hat noch Bestand. Bitte zuerst umlagern.", { isActive: ["Lagerplatz hat noch Bestand."] });
    const blockers = await deactivationBlockers(ctx.organizationId, [id], { stock: false });
    if (blockers.length) throw new ConflictError(`Der Lagerplatz kann nicht deaktiviert werden: ${blockers.join("; ")}.`, { reason: "IN_USE", blockers });
  }
  await db.$transaction([
    db.warehouseLocation.update({ where: { id }, data: { zone: v.zone, description: v.description, isActive: v.isActive } }),
    db.auditLog.create({
      data: {
        organizationId: ctx.organizationId,
        entityType: "WarehouseLocation",
        entityId: id,
        action: "UPDATE",
        changes: { zone: { old: loc.zone, new: v.zone }, description: { old: loc.description, new: v.description }, isActive: { old: loc.isActive, new: v.isActive } },
        userId: ctx.userId,
        userName: ctx.userName,
      },
    }),
  ]);
}

// ─────────────────────────────────────────────────────────────
// Märkte und Lager ändern, Lagerplätze in Serie
// ─────────────────────────────────────────────────────────────

const OPEN_CUSTOMER_ORDER = ["DRAFT", "CONFIRMED", "READY", "PARTIALLY_DELIVERED"] as const;
const OPEN_PURCHASE_ORDER = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "ORDERED", "PARTIALLY_RECEIVED"] as const;

/** Gründe, die das Deaktivieren der Lagerplätze verhindern (leer = möglich) */
async function deactivationBlockers(organizationId: string, locationIds: string[], opts: { stock?: boolean; storeId?: string; warehouseId?: string } = {}): Promise<string[]> {
  const ids = { in: locationIds };
  const [stock, settings, registers, purchases, counting, orders] = await Promise.all([
    opts.stock === false ? 0 : db.stockBalance.count({ where: { locationId: ids, quantity: { not: 0 } } }),
    db.inventorySettings.findUnique({ where: { organizationId } }),
    db.cashRegister.findMany({ where: { organizationId, isActive: true, OR: [{ locationId: ids }, ...(opts.storeId ? [{ storeId: opts.storeId }] : [])] }, select: { code: true } }),
    db.purchaseOrder.count({ where: { organizationId, deliveryLocationId: ids, status: { in: [...OPEN_PURCHASE_ORDER] } } }),
    opts.warehouseId || opts.storeId
      ? db.inventorySession.count({ where: { organizationId, status: "COUNTING", ...(opts.warehouseId ? { warehouseId: opts.warehouseId } : { warehouse: { storeId: opts.storeId } }) } })
      : Promise.resolve(0),
    opts.storeId ? db.customerOrder.count({ where: { organizationId, storeId: opts.storeId, status: { in: [...OPEN_CUSTOMER_ORDER] } } }) : Promise.resolve(0),
  ]);
  const out: string[] = [];
  if (stock) out.push(`${stock} ${stock === 1 ? "Bestandsposition" : "Bestandspositionen"} (bitte zuerst umlagern)`);
  if (settings?.defaultReceivingLocationId && locationIds.includes(settings.defaultReceivingLocationId)) out.push("Standard-Lagerplatz für den Wareneingang (Bestandsregeln)");
  if (registers.length) out.push(`aktive ${registers.length === 1 ? "Kasse" : "Kassen"} ${registers.map((r) => r.code).join(", ")}`);
  if (purchases) out.push(`${purchases} offene ${purchases === 1 ? "Bestellung liefert" : "Bestellungen liefern"} hierher`);
  if (counting) out.push(`laufende Inventur`);
  if (orders) out.push(`${orders} offene ${orders === 1 ? "Kundenauftrag" : "Kundenaufträge"}`);
  return out;
}

const changed = <T extends Record<string, unknown>>(before: T, after: Partial<T>) => {
  const c: Record<string, { old: unknown; new: unknown }> = {};
  for (const k of Object.keys(after)) if ((before[k] ?? null) !== (after[k] ?? null)) c[k] = { old: before[k] ?? null, new: after[k] ?? null };
  return c;
};

/** Anschrift, Name und Status eines Markts ändern; das Kürzel bleibt (steht auf Belegen und Etiketten) */
export async function updateStore(ctx: InventoryContext, id: string, input: unknown): Promise<void> {
  requirePermission(ctx, "inventory.settings");
  const v = parse(storeUpdateSchema, input);
  const store = isUuid(id) ? await db.store.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { warehouses: { include: { locations: { select: { id: true } } } } } }) : null;
  if (!store) throw new NotFoundError("Markt nicht gefunden.");
  if (!v.isActive && store.isActive) {
    const others = await db.store.count({ where: { organizationId: ctx.organizationId, isActive: true, id: { not: id } } });
    const blockers = await deactivationBlockers(ctx.organizationId, store.warehouses.flatMap((w) => w.locations.map((l) => l.id)), { storeId: id });
    if (!others) blockers.unshift("es ist der einzige aktive Markt");
    if (blockers.length) throw new ConflictError(`Der Markt kann nicht deaktiviert werden: ${blockers.join("; ")}.`, { reason: "IN_USE", blockers });
  }
  const changes = changed(store as unknown as Record<string, unknown>, v);
  if (!Object.keys(changes).length) return;
  await db.$transaction([
    db.store.update({ where: { id }, data: v }),
    db.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "Store", entityId: id, action: "UPDATE", changes: changes as Prisma.InputJsonValue, userId: ctx.userId, userName: ctx.userName } }),
  ]);
}

/** Name und Status eines Lagers ändern; aktivieren nur in einem aktiven Markt */
export async function updateWarehouse(ctx: InventoryContext, id: string, input: unknown): Promise<void> {
  requirePermission(ctx, "inventory.settings");
  const v = parse(warehouseUpdateSchema, input);
  const wh = isUuid(id) ? await db.warehouse.findFirst({ where: { id, store: { organizationId: ctx.organizationId } }, include: { store: true, locations: { select: { id: true } } } }) : null;
  if (!wh) throw new NotFoundError("Lager nicht gefunden.");
  if (v.isActive && !wh.isActive && !wh.store.isActive) throw new ConflictError("Der Markt ist deaktiviert. Bitte zuerst den Markt aktivieren.", { reason: "STORE_INACTIVE" });
  if (!v.isActive && wh.isActive) {
    const blockers = await deactivationBlockers(ctx.organizationId, wh.locations.map((l) => l.id), { warehouseId: id });
    if (blockers.length) throw new ConflictError(`Das Lager kann nicht deaktiviert werden: ${blockers.join("; ")}.`, { reason: "IN_USE", blockers });
  }
  const changes = changed({ name: wh.name, isActive: wh.isActive }, v);
  if (!Object.keys(changes).length) return;
  await db.$transaction([
    db.warehouse.update({ where: { id }, data: v }),
    db.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "Warehouse", entityId: id, action: "UPDATE", changes: changes as Prisma.InputJsonValue, userId: ctx.userId, userName: ctx.userName } }),
  ]);
}

export type LocationSeriesResult = { warehouseLabel: string; codes: { code: string; exists: boolean }[]; toCreate: number; created: number };

/** Lagerplätze in Serie (Vorschau oder Anlage); vorhandene Nummern werden übersprungen */
export async function createLocationSeries(ctx: InventoryContext, input: unknown): Promise<LocationSeriesResult> {
  requirePermission(ctx, "inventory.settings");
  const v = parse(locationSeriesSchema, input);
  const wh = await db.warehouse.findFirst({ where: { id: v.warehouseId, store: { organizationId: ctx.organizationId } }, include: { store: true } });
  if (!wh) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { warehouseId: ["Lager existiert nicht."] });
  if (!wh.isActive || !wh.store.isActive) throw new ConflictError("Das Lager oder der Markt ist deaktiviert.", { reason: "INACTIVE" });
  const g = generateLocationCodes(v);
  if (!g.ok) throw new ValidationError(g.message, { [g.field]: [g.message] });
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`location-series:${wh.id}`}))`;
    const existing = new Set((await tx.warehouseLocation.findMany({ where: { warehouseId: wh.id, code: { in: g.codes } }, select: { code: true } })).map((l) => l.code));
    const codes = g.codes.map((code) => ({ code, exists: existing.has(code) }));
    const fresh = codes.filter((c) => !c.exists).map((c) => c.code);
    const result = { warehouseLabel: `${wh.store.code} · ${wh.code} ${wh.name}`, codes, toCreate: fresh.length, created: 0 };
    if (v.preview || fresh.length === 0) return result;
    const { count } = await tx.warehouseLocation.createMany({ data: fresh.map((code) => ({ warehouseId: wh.id, code, zone: v.zone })), skipDuplicates: true });
    await tx.auditLog.create({
      data: { organizationId: ctx.organizationId, entityType: "Warehouse", entityId: wh.id, action: "CREATE_LOCATIONS", changes: { count, first: fresh[0], last: fresh.at(-1), skipped: codes.length - fresh.length, zone: v.zone } as Prisma.InputJsonValue, userId: ctx.userId, userName: ctx.userName },
    });
    return { ...result, created: count };
  });
}
