import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { NotFoundError, ValidationError } from "@/server/errors";
import { isUuid, parse, type InventoryContext } from "./context";
import { inventorySettingsSchema, locationUpdateSchema, structureCreateSchema } from "./schema";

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
    where: { warehouse: { store: { organizationId } }, ...(opts.includeInactive ? {} : { isActive: true, warehouse: { isActive: true, store: { organizationId } } }) },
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
    city: string | null;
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
      city: s.city,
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
