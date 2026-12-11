import { randomUUID } from "node:crypto";
import Papa from "papaparse";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { ConflictError, NotFoundError } from "@/server/errors";
import type { PricingContext } from "./service";

/**
 * Kassenübergabe von Preisänderungen.
 *
 * Die eigene Kasse (Entscheidung E1, Modul pos) liest Preise direkt aus der Preisliste. Für
 * Fremdsysteme stellt MÜLLER ONE die fälligen Preisänderungen weiterhin als neutrale CSV-Datei bereit
 * (Testadapter „CSV-Preisdatei“), die in eine Kasse importiert werden kann. Jede Änderung wird
 * genau einmal exportiert; eine Datei kann über ihre Export-ID erneut heruntergeladen werden.
 */

export type PosQueueItem = {
  id: string;
  status: string;
  createdAt: string;
  processedAt: string | null;
  exportBatchId: string | null;
  payload: Record<string, unknown>;
};

export async function listPosQueue(ctx: PricingContext, opts: { status?: "PENDING" | "EXPORTED" } = {}): Promise<{ items: PosQueueItem[]; pending: number; batches: { id: string; exportedAt: string; count: number }[] }> {
  requirePermission(ctx, "price.read");
  const where = { organizationId: ctx.organizationId, type: "POS_PRICE_UPDATE" };
  const [items, pending, batches] = await Promise.all([
    db.integrationJob.findMany({ where: { ...where, status: opts.status ?? "PENDING" }, orderBy: { createdAt: "desc" }, take: 200 }),
    db.integrationJob.count({ where: { ...where, status: "PENDING" } }),
    db.integrationJob.groupBy({ by: ["exportBatchId"], where: { ...where, status: "EXPORTED" }, _count: { _all: true }, _max: { processedAt: true }, orderBy: { _max: { processedAt: "desc" } }, take: 20 }),
  ]);
  return {
    items: items.map((i) => ({ id: i.id, status: i.status, createdAt: i.createdAt.toISOString(), processedAt: i.processedAt?.toISOString() ?? null, exportBatchId: i.exportBatchId, payload: i.payload as Record<string, unknown> })),
    pending,
    batches: batches.filter((b) => b.exportBatchId).map((b) => ({ id: b.exportBatchId!, exportedAt: b._max.processedAt!.toISOString(), count: b._count._all })),
  };
}

const HEADER = ["Ereignis", "Preisliste", "Artikelnummer", "GTIN", "Bezeichnung", "Einheit", "Steuerschlüssel", "USt %", "Bruttopreis", "Aktion", "Gültig ab", "Gültig bis"];

function toCsv(rows: { payload: unknown }[]): string {
  const data = rows.map(({ payload }) => {
    const p = payload as Record<string, string | null | boolean>;
    const num = (v: unknown) => (v === null || v === undefined ? "" : String(v).replace(".", ","));
    return [p.event, p.priceList, p.articleNumber, p.gtin ?? "", p.name, p.unit, p.taxKey ?? "", num(p.taxRatePercent), p.grossPrice === null ? "KEIN PREIS" : num(p.grossPrice), p.isPromotion ? "ja" : "nein", p.validFrom, p.validTo ?? ""];
  });
  // Semikolon und BOM: direkt in deutschem Excel und gängigen Kassenimporten lesbar
  return "﻿" + Papa.unparse({ fields: HEADER, data: data as string[][] }, { delimiter: ";" });
}

/** Exportiert alle offenen Preisänderungen in eine CSV-Datei und markiert sie als übergeben. */
export async function exportPosPrices(ctx: PricingContext, clock: { now?: Date } = {}): Promise<{ batchId: string; count: number; csv: string }> {
  requirePermission(ctx, "price.settings");
  const now = clock.now ?? new Date();
  const batchId = randomUUID();
  return db.$transaction(async (tx) => {
    // Zeilen sperren, damit parallele Exporte nichts doppelt übergeben
    const ids = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM integration_jobs
      WHERE organization_id = ${ctx.organizationId}::uuid AND type = 'POS_PRICE_UPDATE' AND status = 'PENDING'
      ORDER BY created_at
      FOR UPDATE SKIP LOCKED`;
    if (!ids.length) throw new ConflictError("Es liegen keine offenen Preisänderungen für die Kasse vor.");
    await tx.integrationJob.updateMany({ where: { id: { in: ids.map((i) => i.id) } }, data: { status: "EXPORTED", processedAt: now, exportBatchId: batchId, attempts: { increment: 1 } } });
    const rows = await tx.integrationJob.findMany({ where: { exportBatchId: batchId }, orderBy: { createdAt: "asc" } });
    await tx.auditLog.create({
      data: { organizationId: ctx.organizationId, entityType: "PosPriceExport", entityId: batchId, action: "EXPORT", changes: { count: rows.length }, userId: ctx.userId, userName: ctx.userName },
    });
    return { batchId, count: rows.length, csv: toCsv(rows) };
  });
}

export async function downloadPosBatch(ctx: PricingContext, batchId: string): Promise<string> {
  requirePermission(ctx, "price.settings");
  if (!/^[0-9a-f-]{36}$/i.test(batchId)) throw new NotFoundError("Export nicht gefunden.");
  const rows = await db.integrationJob.findMany({ where: { organizationId: ctx.organizationId, exportBatchId: batchId }, orderBy: { createdAt: "asc" } });
  if (!rows.length) throw new NotFoundError("Export nicht gefunden.");
  return toCsv(rows);
}
