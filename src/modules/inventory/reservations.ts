import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { ConflictError, NotFoundError, ValidationError } from "@/server/errors";
import { actorOf, isUuid, parse, type Clock, type InventoryContext } from "./context";
import { postStock, type Actor, type StockIssue } from "./ledger";
import { reservationCloseSchema, reservationCreateSchema } from "./schema";

/**
 * Reservierungen: Ware wird von „frei verfügbar“ nach „reserviert“ umgebucht (Ledger-Buchung, Buchbestand
 * unverändert). Auflösen bucht zurück, Ausgeben bucht die Ware aus dem reservierten Bestand aus.
 * Reservieren ist nur aus vorhandenem freien Bestand möglich – unabhängig von der Regel für negative Bestände.
 */

export type ReservationView = {
  id: string;
  productId: string;
  articleNumber: string;
  productName: string;
  unit: string;
  locationId: string;
  locationCode: string;
  quantity: string;
  status: "ACTIVE" | "RELEASED" | "CONSUMED" | "EXPIRED";
  reference: string;
  note: string | null;
  expiresAt: string | null;
  expired: boolean;
  createdAt: string;
  createdByName: string;
  closedAt: string | null;
  closedByName: string | null;
  closeReason: string | null;
  /** Kundenauftrag, für den reserviert ist (Phase 5) */
  customerOrder: { id: string; number: string } | null;
};

async function loadReservation(organizationId: string, id: string, now: Date): Promise<ReservationView> {
  const r = await db.stockReservation.findFirst({ where: { id, organizationId }, include: { product: { include: { baseUnit: true } }, location: true, customerOrder: { select: { id: true, number: true } } } });
  if (!r) throw new NotFoundError("Reservierung nicht gefunden.");
  return toView(r, now);
}

function toView(
  r: { id: string; productId: string; locationId: string; quantity: { toFixed: (n: number) => string }; status: ReservationView["status"]; reference: string; note: string | null; expiresAt: Date | null; createdAt: Date; createdByName: string; closedAt: Date | null; closedByName: string | null; closeReason: string | null; product: { articleNumber: string; name: string; baseUnit: { code: string } }; location: { code: string }; customerOrder: { id: string; number: string } | null },
  now: Date,
): ReservationView {
  return {
    id: r.id,
    productId: r.productId,
    articleNumber: r.product.articleNumber,
    productName: r.product.name,
    unit: r.product.baseUnit.code,
    locationId: r.locationId,
    locationCode: r.location.code,
    quantity: r.quantity.toFixed(3),
    status: r.status,
    reference: r.reference,
    note: r.note,
    expiresAt: r.expiresAt?.toISOString() ?? null,
    expired: r.status === "ACTIVE" && !!r.expiresAt && r.expiresAt <= now,
    createdAt: r.createdAt.toISOString(),
    createdByName: r.createdByName,
    closedAt: r.closedAt?.toISOString() ?? null,
    closedByName: r.closedByName,
    closeReason: r.closeReason,
    customerOrder: r.customerOrder ? { id: r.customerOrder.id, number: r.customerOrder.number } : null,
  };
}

export async function createReservation(ctx: InventoryContext, input: unknown, clock: Clock = {}): Promise<ReservationView & { replayed: boolean; warnings: StockIssue[] }> {
  requirePermission(ctx, "inventory.reserve");
  const now = clock.now ?? new Date();
  const v = parse(reservationCreateSchema, input);
  const expiresAt = v.expiresAt ? new Date(v.expiresAt) : null;
  if (expiresAt && expiresAt <= now) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { expiresAt: ["Das Ablaufdatum muss in der Zukunft liegen."] });
  // Aus dem Idempotenzschlüssel abgeleitete ID: eine Wiederholung führt zur selben Reservierung
  const reservationId = deterministicUuid(`${ctx.organizationId}:RES:${v.idempotencyKey}`);
  const quantity = new Decimal(v.quantity);
  const result = await postStock(
    {
      organizationId: ctx.organizationId,
      type: "RESERVATION",
      idempotencyKey: `RES:${v.idempotencyKey}`,
      sourceType: "StockReservation",
      sourceId: reservationId,
      reason: v.reference,
      note: v.note,
      lines: [
        { productId: v.productId, locationId: v.locationId, bucket: "UNRESTRICTED", quantity: quantity.neg() },
        { productId: v.productId, locationId: v.locationId, bucket: "RESERVED", quantity },
      ],
      actor: actorOf(ctx),
      now,
      negativeCheck: "STRICT",
    },
    async (tx, posting) => {
      await tx.stockReservation.create({
        data: {
          id: reservationId,
          organizationId: ctx.organizationId,
          productId: v.productId,
          locationId: v.locationId,
          quantity: quantity.toFixed(3),
          reference: v.reference,
          note: v.note,
          expiresAt,
          createdById: ctx.userId,
          createdByName: ctx.userName,
          createdAt: now,
        },
      });
      await tx.auditLog.create({
        data: { organizationId: ctx.organizationId, entityType: "StockReservation", entityId: reservationId, action: "CREATE", changes: { postingId: posting.postingId, quantity: quantity.toFixed(3), reference: v.reference }, userId: ctx.userId, userName: ctx.userName },
      });
    },
  );
  return { ...(await loadReservation(ctx.organizationId, reservationId, now)), replayed: result.replayed, warnings: result.warnings };
}

/** UUID (Version 8, RFC 9562) aus einem Text – gleiche Eingabe, gleiche ID */
export function deterministicUuid(seed: string): string {
  const h = createHash("sha256").update(seed).digest("hex");
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

async function closeReservationInternal(organizationId: string, id: string, action: "RELEASE" | "CONSUME" | "EXPIRE", actor: Actor, reason: string | null, now: Date) {
  const r = await db.stockReservation.findFirst({ where: { id, organizationId }, include: { customerOrder: { select: { number: true } } } });
  if (!r) throw new NotFoundError("Reservierung nicht gefunden.");
  // Reservierungen aus Kundenaufträgen werden nur über den Auftrag ausgegeben oder aufgelöst (Ausgabemenge, Auftragsstatus)
  if (r.customerOrder && r.status === "ACTIVE") {
    const hint = action === "CONSUME" ? "Bitte die Ware dort ausgeben." : "Bitte den Auftrag dort zur Bearbeitung öffnen oder stornieren.";
    throw new ConflictError(`Diese Reservierung gehört zum Kundenauftrag ${r.customerOrder.number}. ${hint}`, { reason: "CUSTOMER_ORDER_RESERVATION" });
  }
  const keyPrefix = action === "CONSUME" ? "RES-OUT" : "RES-REL";
  if (r.status !== "ACTIVE") {
    // Wiederholung derselben Aktion ist unschädlich
    const same = (action === "CONSUME" && r.status === "CONSUMED") || (action === "RELEASE" && r.status === "RELEASED") || (action === "EXPIRE" && r.status === "EXPIRED");
    if (same) return;
    throw new ConflictError("Die Reservierung ist bereits abgeschlossen.");
  }
  const q = new Decimal(r.quantity.toString());
  const status = action === "CONSUME" ? "CONSUMED" : action === "RELEASE" ? "RELEASED" : "EXPIRED";
  await postStock(
    {
      organizationId,
      type: action === "CONSUME" ? "SALE" : "RESERVATION_RELEASE",
      idempotencyKey: `${keyPrefix}:${r.id}`,
      sourceType: "StockReservation",
      sourceId: r.id,
      reason: reason ?? (action === "EXPIRE" ? "Reservierung abgelaufen" : null),
      lines:
        action === "CONSUME"
          ? [{ productId: r.productId, locationId: r.locationId, bucket: "RESERVED", quantity: q.neg() }]
          : [
              { productId: r.productId, locationId: r.locationId, bucket: "RESERVED", quantity: q.neg() },
              { productId: r.productId, locationId: r.locationId, bucket: "UNRESTRICTED", quantity: q },
            ],
      actor,
      now,
      negativeCheck: "STRICT",
    },
    async (tx) => {
      const updated = await tx.stockReservation.updateMany({ where: { id: r.id, status: "ACTIVE" }, data: { status, closedAt: now, closedByName: actor.userName, closeReason: reason } });
      if (updated.count === 0) throw new ConflictError("Die Reservierung wurde zwischenzeitlich abgeschlossen.");
    },
  );
}

export async function closeReservation(ctx: InventoryContext, id: string, input: unknown, clock: Clock = {}): Promise<ReservationView> {
  requirePermission(ctx, "inventory.reserve");
  const now = clock.now ?? new Date();
  const v = parse(reservationCloseSchema, input);
  if (!isUuid(id)) throw new NotFoundError("Reservierung nicht gefunden.");
  await closeReservationInternal(ctx.organizationId, id, v.action, actorOf(ctx), v.reason, now);
  return loadReservation(ctx.organizationId, id, now);
}

export async function listReservations(ctx: InventoryContext, query: { status?: string; productId?: string } = {}, clock: Clock = {}): Promise<ReservationView[]> {
  requirePermission(ctx, "inventory.read");
  const now = clock.now ?? new Date();
  const status = query.status === "ALL" ? undefined : query.status === "CLOSED" ? { in: ["RELEASED", "CONSUMED", "EXPIRED"] as ("RELEASED" | "CONSUMED" | "EXPIRED")[] } : ("ACTIVE" as const);
  const rows = await db.stockReservation.findMany({
    where: { organizationId: ctx.organizationId, ...(status ? { status } : {}), ...(query.productId && isUuid(query.productId) ? { productId: query.productId } : {}) },
    include: { product: { include: { baseUnit: true } }, location: true, customerOrder: { select: { id: true, number: true } } },
    orderBy: [{ createdAt: "desc" }],
    take: 300,
  });
  return rows.map((r) => toView(r, now));
}

/** Systemjob: löst abgelaufene Reservierungen auf (idempotent, mehrfach parallel ausführbar). */
export async function releaseExpiredReservations(now: Date = new Date()): Promise<{ released: number; failed: number }> {
  const due = await db.stockReservation.findMany({ where: { status: "ACTIVE", expiresAt: { lte: now } }, select: { id: true, organizationId: true }, take: 500 });
  let released = 0;
  let failed = 0;
  for (const r of due) {
    try {
      await closeReservationInternal(r.organizationId, r.id, "EXPIRE", { userId: "system", userName: "System (Ablauf)" }, "Reservierung abgelaufen", now);
      released++;
    } catch (e) {
      failed++;
      console.error("[reservierungen] Auflösen fehlgeschlagen", r.id, e);
    }
  }
  return { released, failed };
}
