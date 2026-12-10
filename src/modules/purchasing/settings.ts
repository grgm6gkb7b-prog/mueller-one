import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { parse, type InventoryContext } from "@/modules/inventory/context";
import { purchasingSettingsSchema } from "./schema";

/** Einkaufsregeln je Organisation. Vorgaben bis zur Entscheidung E12: Freigabe ab 2.500 € netto, Bedarf aus 90 Tagen. */
export type PurchasingSettingsValues = { approvalThreshold: string; demandWindowDays: number };

export const DEFAULT_PURCHASING_SETTINGS: PurchasingSettingsValues = { approvalThreshold: "2500.00", demandWindowDays: 90 };

export async function loadPurchasingSettings(organizationId: string, client: Prisma.TransactionClient | typeof db = db): Promise<PurchasingSettingsValues> {
  const s = await client.purchasingSettings.findUnique({ where: { organizationId } });
  if (!s) return DEFAULT_PURCHASING_SETTINGS;
  return { approvalThreshold: s.approvalThreshold.toFixed(2), demandWindowDays: s.demandWindowDays };
}

export async function getPurchasingSettings(ctx: InventoryContext): Promise<PurchasingSettingsValues> {
  requirePermission(ctx, "purchase.read");
  return loadPurchasingSettings(ctx.organizationId);
}

export async function updatePurchasingSettings(ctx: InventoryContext, input: unknown): Promise<PurchasingSettingsValues> {
  requirePermission(ctx, "purchase.settings");
  const v = parse(purchasingSettingsSchema, input);
  const before = await loadPurchasingSettings(ctx.organizationId);
  await db.$transaction(async (tx) => {
    await tx.purchasingSettings.upsert({
      where: { organizationId: ctx.organizationId },
      create: { organizationId: ctx.organizationId, approvalThreshold: v.approvalThreshold, demandWindowDays: v.demandWindowDays, updatedById: ctx.userId },
      update: { approvalThreshold: v.approvalThreshold, demandWindowDays: v.demandWindowDays, updatedById: ctx.userId },
    });
    const changes: Record<string, { old: unknown; new: unknown }> = {};
    if (Number(before.approvalThreshold) !== Number(v.approvalThreshold)) changes.approvalThreshold = { old: before.approvalThreshold, new: v.approvalThreshold };
    if (before.demandWindowDays !== v.demandWindowDays) changes.demandWindowDays = { old: before.demandWindowDays, new: v.demandWindowDays };
    if (Object.keys(changes).length) {
      await tx.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "PurchasingSettings", entityId: ctx.organizationId, action: "UPDATE", changes: changes as Prisma.InputJsonValue, userId: ctx.userId, userName: ctx.userName } });
    }
  });
  return loadPurchasingSettings(ctx.organizationId);
}
