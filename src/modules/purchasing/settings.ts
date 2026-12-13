import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { parse, type InventoryContext } from "@/modules/inventory/context";
import { purchasingSettingsSchema } from "./schema";

/** Einkaufsregeln je Organisation. Freigabe ab 2.500 € netto (entschieden, E12), Bedarf aus 90 Tagen (Vorgabe A22), Preistoleranz der Rechnungsprüfung 2 % und höchstens 10 € je Position (Vorgabe A45). */
export type PurchasingSettingsValues = { approvalThreshold: string; demandWindowDays: number; invoicePriceTolerancePercent: string; invoicePriceToleranceAmount: string };

export const DEFAULT_PURCHASING_SETTINGS: PurchasingSettingsValues = { approvalThreshold: "2500.00", demandWindowDays: 90, invoicePriceTolerancePercent: "2.00", invoicePriceToleranceAmount: "10.00" };

export async function loadPurchasingSettings(organizationId: string, client: Prisma.TransactionClient | typeof db = db): Promise<PurchasingSettingsValues> {
  const s = await client.purchasingSettings.findUnique({ where: { organizationId } });
  if (!s) return DEFAULT_PURCHASING_SETTINGS;
  return { approvalThreshold: s.approvalThreshold.toFixed(2), demandWindowDays: s.demandWindowDays, invoicePriceTolerancePercent: s.invoicePriceTolerancePercent.toFixed(2), invoicePriceToleranceAmount: s.invoicePriceToleranceAmount.toFixed(2) };
}

export async function getPurchasingSettings(ctx: InventoryContext): Promise<PurchasingSettingsValues> {
  requirePermission(ctx, "purchase.read");
  return loadPurchasingSettings(ctx.organizationId);
}

export async function updatePurchasingSettings(ctx: InventoryContext, input: unknown): Promise<PurchasingSettingsValues> {
  requirePermission(ctx, "purchase.settings");
  const v = parse(purchasingSettingsSchema, input);
  const before = await loadPurchasingSettings(ctx.organizationId);
  const next = {
    approvalThreshold: v.approvalThreshold,
    demandWindowDays: v.demandWindowDays,
    invoicePriceTolerancePercent: v.invoicePriceTolerancePercent ?? before.invoicePriceTolerancePercent,
    invoicePriceToleranceAmount: v.invoicePriceToleranceAmount ?? before.invoicePriceToleranceAmount,
  };
  await db.$transaction(async (tx) => {
    await tx.purchasingSettings.upsert({
      where: { organizationId: ctx.organizationId },
      create: { organizationId: ctx.organizationId, ...next, updatedById: ctx.userId },
      update: { ...next, updatedById: ctx.userId },
    });
    const changes: Record<string, { old: unknown; new: unknown }> = {};
    for (const k of ["approvalThreshold", "invoicePriceTolerancePercent", "invoicePriceToleranceAmount"] as const) {
      if (Number(before[k]) !== Number(next[k])) changes[k] = { old: before[k], new: next[k] };
    }
    if (before.demandWindowDays !== next.demandWindowDays) changes.demandWindowDays = { old: before.demandWindowDays, new: next.demandWindowDays };
    if (Object.keys(changes).length) {
      await tx.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "PurchasingSettings", entityId: ctx.organizationId, action: "UPDATE", changes: changes as Prisma.InputJsonValue, userId: ctx.userId, userName: ctx.userName } });
    }
  });
  return loadPurchasingSettings(ctx.organizationId);
}
