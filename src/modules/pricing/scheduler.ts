import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { dec, loadPriceLists, listContext, resolvePrices, type PriceRow, type Tx } from "./data";

/**
 * Preis-Scheduler: verarbeitet fällige Preiswechsel.
 *
 * Welcher Preis gilt, ergibt sich jederzeit direkt aus der Preishistorie (resolve.ts) – der
 * Scheduler ändert daran nichts. Er stößt nur die Folgeprozesse an, sobald ein Preis wirksam
 * wird bzw. ein befristeter Preis endet:
 *   - Eintrag in die Kassen-Ausgangswarteschlange (integration_jobs, Typ POS_PRICE_UPDATE)
 *   - Protokolleintrag im Audit Log
 * Jeder Schritt ist idempotent (bedingte Updates + eindeutiger idempotency_key), mehrere
 * parallel laufende Instanzen buchen nichts doppelt.
 */

export type SchedulerResult = { activated: number; ended: number };

async function posPayload(tx: Tx, price: PriceRow, at: Date, event: "START" | "END") {
  const { central, lists } = await loadPriceLists(price.organizationId, tx);
  const list = lists.find((l) => l.id === price.priceListId)!;
  const product = await tx.product.findUniqueOrThrow({
    where: { id: price.productId },
    include: { barcodes: { where: { isPrimary: true } }, taxCode: true, salesUnit: true, baseUnit: true },
  });
  const effective = (await resolvePrices(price.organizationId, [price.productId], at, listContext(list, central), tx)).get(price.productId)?.effective ?? null;
  return {
    event,
    priceId: price.id,
    priceList: list.code,
    storeId: list.storeId,
    productId: product.id,
    articleNumber: product.articleNumber,
    gtin: product.barcodes[0]?.code ?? null,
    name: product.name,
    unit: (product.salesUnit ?? product.baseUnit).code,
    taxKey: product.taxCode?.key ?? null,
    /** Ab jetzt an der Kasse gültiger Bruttopreis (null = kein Preis mehr gültig) */
    grossPrice: effective ? dec(effective.row.grossPrice) : null,
    taxRatePercent: effective ? dec(effective.row.taxRatePercent) : null,
    isPromotion: effective?.type === "PROMOTION",
    validFrom: at.toISOString(),
    validTo: effective?.validTo ? effective.validTo.toISOString() : null,
  };
}

async function audit(tx: Tx, price: PriceRow, action: string, changes: Record<string, unknown>) {
  await tx.auditLog.create({
    data: {
      organizationId: price.organizationId,
      entityType: "Price",
      entityId: price.id,
      action,
      changes: changes as Prisma.InputJsonValue,
      userId: null,
      userName: "Preis-Scheduler",
    },
  });
}

/** Markiert einen wirksam gewordenen Preis und legt die Kassenübergabe an. true, wenn diese Instanz ihn verarbeitet hat. */
export async function activatePriceTx(tx: Tx, price: PriceRow, now: Date): Promise<boolean> {
  const claimed = await tx.price.updateMany({
    where: { id: price.id, status: "APPROVED", activatedAt: null, effectiveFrom: { lte: now } },
    data: { activatedAt: now },
  });
  if (claimed.count === 0) return false;
  const at = price.effectiveFrom!;
  await tx.integrationJob.createMany({
    data: [{ organizationId: price.organizationId, type: "POS_PRICE_UPDATE", idempotencyKey: `price:${price.id}:start`, payload: await posPayload(tx, price, at, "START") }],
    skipDuplicates: true,
  });
  await audit(tx, price, "PRICE_ACTIVATED", { effectiveFrom: at.toISOString(), grossPrice: dec(price.grossPrice) });
  return true;
}

async function endPriceTx(tx: Tx, price: PriceRow, now: Date): Promise<boolean> {
  const claimed = await tx.price.updateMany({
    where: { id: price.id, status: "APPROVED", activatedAt: { not: null }, endProcessedAt: null, validTo: { lte: now } },
    data: { endProcessedAt: now },
  });
  if (claimed.count === 0) return false;
  await tx.integrationJob.createMany({
    data: [{ organizationId: price.organizationId, type: "POS_PRICE_UPDATE", idempotencyKey: `price:${price.id}:end`, payload: await posPayload(tx, price, price.validTo!, "END") }],
    skipDuplicates: true,
  });
  await audit(tx, price, "PRICE_ENDED", { validTo: price.validTo!.toISOString() });
  return true;
}

/** Verarbeitet alle fälligen Preiswechsel (optional nur einer Organisation). */
export async function runPriceScheduler(options: { now?: Date; organizationId?: string; batchSize?: number } = {}): Promise<SchedulerResult> {
  const now = options.now ?? new Date();
  const batch = options.batchSize ?? 200;
  const org = options.organizationId ? { organizationId: options.organizationId } : {};
  const result: SchedulerResult = { activated: 0, ended: 0 };

  for (;;) {
    const due = await db.price.findMany({
      where: { ...org, status: "APPROVED", activatedAt: null, effectiveFrom: { lte: now } },
      orderBy: { effectiveFrom: "asc" },
      take: batch,
    });
    for (const p of due) if (await db.$transaction((tx) => activatePriceTx(tx, p, now))) result.activated++;
    if (due.length < batch) break;
  }
  for (;;) {
    const ending = await db.price.findMany({
      where: { ...org, status: "APPROVED", activatedAt: { not: null }, endProcessedAt: null, validTo: { lte: now } },
      orderBy: { validTo: "asc" },
      take: batch,
    });
    for (const p of ending) if (await db.$transaction((tx) => endPriceTx(tx, p, now))) result.ended++;
    if (ending.length < batch) break;
  }
  return result;
}
