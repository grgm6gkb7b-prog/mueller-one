import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { ConflictError, InsufficientStockError, StockLockedError, ValidationError } from "@/server/errors";
import { BUCKET_LABELS, type Bucket, type PostingType } from "./labels";
import { checkQuantity } from "./quantity";

/**
 * Buchungskern des Stock Movement Ledgers.
 *
 * - Jede Bestandsänderung ist ein unveränderlicher Beleg (stock_postings) mit Zeilen (stock_movements).
 *   Die Bestände (stock_balances) schreibt ein Datenbank-Trigger aus den Zeilen fort.
 * - Idempotenz: UNIQUE(organization_id, idempotency_key). Eine Wiederholung mit gleichem Inhalt liefert
 *   den vorhandenen Beleg zurück; eine Wiederholung mit anderem Inhalt wird als Konflikt abgewiesen.
 * - Nebenläufigkeit: Die betroffenen Bestandszeilen werden in fester Reihenfolge gesperrt
 *   (SELECT … FOR UPDATE), dann geprüft und gebucht. Gleichzeitige Buchungen auf denselben Artikel
 *   werden dadurch nacheinander ausgeführt; es gehen keine Mengen verloren.
 * - Inventursperre: Buchungen nehmen eine geteilte Advisory-Sperre je Organisation; das Starten einer
 *   Inventur eine exklusive. So entsteht der Stichtagsbestand nie mitten in einer Buchung.
 */

export type Tx = Prisma.TransactionClient;
export type Actor = { userId: string; userName: string };
export type StockIssue = { code: string; message: string };
export type SourceType = "MANUAL" | "GoodsReceipt" | "InventorySession" | "StockReservation" | "CustomerOrder" | "CustomerReturn" | "SupplierReturn" | "PosReceipt";

export type LedgerLine = { productId: string; locationId: string; bucket: Bucket; quantity: Decimal | string };

export type PostingRequest = {
  organizationId: string;
  type: PostingType;
  idempotencyKey: string;
  sourceType: SourceType;
  sourceId?: string | null;
  reason?: string | null;
  note?: string | null;
  reversalOfId?: string | null;
  lines: LedgerLine[];
  actor: Actor;
  now: Date;
  /**
   * POLICY: Regel für negativen freien Bestand aus den Einstellungen anwenden (Standard).
   * STRICT: jede Unterdeckung ablehnen (z. B. Reservierung nur aus freiem Bestand).
   * SKIP: nur die festen Regeln prüfen (Inventurkorrektur bildet die Zählung ab).
   */
  negativeCheck?: "POLICY" | "STRICT" | "SKIP";
  /** Inventur, deren Sperre für diese Buchung nicht gilt (ihre eigene Differenzbuchung) */
  ownInventorySessionId?: string;
};

export type PostingResult = { postingId: string; replayed: boolean; warnings: StockIssue[] };

type NormalizedLine = { productId: string; locationId: string; bucket: Bucket; quantity: Decimal };

const TX_OPTIONS = { maxWait: 15_000, timeout: 30_000 };

/** Fasst gleiche Schlüssel zusammen, entfernt Nullzeilen und sortiert stabil (Sperrreihenfolge). */
export function normalizeLines(lines: LedgerLine[]): NormalizedLine[] {
  const map = new Map<string, NormalizedLine>();
  for (const l of lines) {
    const key = `${l.productId}|${l.locationId}|${l.bucket}`;
    const q = new Decimal(l.quantity);
    const prev = map.get(key);
    if (prev) prev.quantity = prev.quantity.plus(q);
    else map.set(key, { productId: l.productId, locationId: l.locationId, bucket: l.bucket, quantity: q });
  }
  return [...map.values()]
    .filter((l) => !l.quantity.isZero())
    .sort((a, b) => a.productId.localeCompare(b.productId) || a.locationId.localeCompare(b.locationId) || a.bucket.localeCompare(b.bucket));
}

/** Fingerabdruck des fachlichen Buchungsinhalts (für die Erkennung abweichender Wiederholungen). */
export function requestHash(req: Pick<PostingRequest, "type" | "sourceType" | "sourceId" | "reversalOfId" | "reason" | "lines">): string {
  const payload = {
    type: req.type,
    sourceType: req.sourceType,
    sourceId: req.sourceId ?? null,
    reversalOfId: req.reversalOfId ?? null,
    reason: req.reason ?? null,
    lines: normalizeLines(req.lines).map((l) => [l.productId, l.locationId, l.bucket, l.quantity.toFixed(3)]),
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

export async function loadNegativePolicy(client: Tx | typeof db, organizationId: string): Promise<"ALLOW" | "WARN" | "BLOCK"> {
  const s = await client.inventorySettings.findUnique({ where: { organizationId }, select: { negativeStockPolicy: true } });
  return s?.negativeStockPolicy ?? "WARN";
}

/** Geteilte Sperre für Buchungen (Inventurstart nimmt die exklusive Sperre). */
export async function lockForPosting(tx: Tx, organizationId: string) {
  await tx.$queryRaw`SELECT 1 AS ok FROM pg_advisory_xact_lock_shared(hashtextextended(${"stock:" + organizationId}, 0))`;
}

/** Exklusive Sperre: wartet, bis laufende Buchungen abgeschlossen sind (Stichtagsbestand). */
export async function lockExclusive(tx: Tx, organizationId: string) {
  await tx.$queryRaw`SELECT 1 AS ok FROM pg_advisory_xact_lock(hashtextextended(${"stock:" + organizationId}, 0))`;
}

type ProductInfo = { id: string; articleNumber: string; name: string; unitName: string; decimals: number; categoryPath: string | null };
type LocationInfo = { id: string; code: string; isActive: boolean };

const productLabel = (p: ProductInfo) => `${p.articleNumber} ${p.name}`;

async function assertNotLocked(tx: Tx, organizationId: string, lines: NormalizedLine[], products: Map<string, ProductInfo>, locations: Map<string, LocationInfo>, ownSessionId?: string) {
  // Nur Zeilen, die den Buchbestand eines Lagerplatzes verändern (Umbuchungen zwischen Bestandsarten nicht)
  const net = new Map<string, { productId: string; locationId: string; q: Decimal }>();
  for (const l of lines) {
    const k = `${l.productId}|${l.locationId}`;
    const e = net.get(k) ?? { productId: l.productId, locationId: l.locationId, q: new Decimal(0) };
    e.q = e.q.plus(l.quantity);
    net.set(k, e);
  }
  const changing = [...net.values()].filter((e) => !e.q.isZero());
  if (!changing.length) return;
  const sessions = await tx.inventorySession.findMany({
    where: {
      organizationId,
      status: "COUNTING",
      locations: { some: { locationId: { in: [...new Set(changing.map((c) => c.locationId))] } } },
      ...(ownSessionId ? { id: { not: ownSessionId } } : {}),
    },
    select: { id: true, number: true, title: true, categoryId: true, locations: { select: { locationId: true } } },
  });
  if (!sessions.length) return;
  const catIds = sessions.map((s) => s.categoryId).filter((c): c is string => !!c);
  const paths = new Map((await tx.productCategory.findMany({ where: { id: { in: catIds } }, select: { id: true, path: true } })).map((c) => [c.id, c.path]));
  for (const c of changing) {
    for (const s of sessions) {
      if (!s.locations.some((l) => l.locationId === c.locationId)) continue;
      const catPath = s.categoryId ? paths.get(s.categoryId) : null;
      const prodPath = products.get(c.productId)?.categoryPath ?? null;
      if (catPath && !(prodPath === catPath || prodPath?.startsWith(catPath + "/"))) continue;
      const loc = locations.get(c.locationId)?.code ?? "?";
      throw new StockLockedError(`Lagerplatz ${loc} ist wegen der laufenden Inventur ${s.number} („${s.title}“) für Buchungen gesperrt. Bitte nach Abschluss der Inventur buchen.`, {
        sessionId: s.id,
        locationId: c.locationId,
        productId: c.productId,
      });
    }
  }
}

/** Führt eine Buchung innerhalb einer bestehenden Transaktion aus (für Belege wie Wareneingang und Inventur). */
export async function postStockTx(tx: Tx, req: PostingRequest): Promise<PostingResult> {
  const lines = normalizeLines(req.lines);
  if (!lines.length) throw new ValidationError("Die Buchung enthält keine Mengenänderung.", { _form: ["Die Buchung enthält keine Mengenänderung."] });
  const org = req.organizationId;
  await lockForPosting(tx, org);

  const productIds = [...new Set(lines.map((l) => l.productId))];
  const locationIds = [...new Set(lines.map((l) => l.locationId))];
  const productRows = await tx.product.findMany({
    where: { id: { in: productIds }, organizationId: org },
    select: { id: true, articleNumber: true, name: true, baseUnit: { select: { name: true, decimals: true } }, category: { select: { path: true } } },
  });
  if (productRows.length !== productIds.length) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { productId: ["Artikel nicht gefunden."] });
  const products = new Map<string, ProductInfo>(
    productRows.map((p) => [p.id, { id: p.id, articleNumber: p.articleNumber, name: p.name, unitName: p.baseUnit.name, decimals: p.baseUnit.decimals, categoryPath: p.category?.path ?? null }]),
  );
  const locationRows = await tx.warehouseLocation.findMany({ where: { id: { in: locationIds }, warehouse: { store: { organizationId: org } } }, select: { id: true, code: true, isActive: true } });
  if (locationRows.length !== locationIds.length) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { locationId: ["Lagerplatz nicht gefunden."] });
  const locations = new Map<string, LocationInfo>(locationRows.map((l) => [l.id, l]));

  for (const l of lines) {
    const p = products.get(l.productId)!;
    const loc = locations.get(l.locationId)!;
    if (l.quantity.gt(0) && !loc.isActive) throw new ValidationError(`Lagerplatz ${loc.code} ist deaktiviert und kann keine Ware aufnehmen.`, { locationId: [`Lagerplatz ${loc.code} ist deaktiviert.`] });
    const check = checkQuantity(l.quantity.abs().toString(), { unitDecimals: p.decimals, unitLabel: p.unitName });
    if (!check.ok) throw new ValidationError(`${productLabel(p)}: ${check.message}`, { quantity: [check.message] });
  }

  await assertNotLocked(tx, org, lines, products, locations, req.ownInventorySessionId);

  // Bestandszeilen in fester Reihenfolge sperren, Ergebnis berechnen und Regeln prüfen
  const tuples = Prisma.join(lines.map((l) => Prisma.sql`(${l.productId}::uuid, ${l.locationId}::uuid, ${l.bucket}::"StockBucket")`));
  const current = await tx.$queryRaw<{ product_id: string; location_id: string; bucket: Bucket; quantity: Prisma.Decimal }[]>`
    SELECT product_id::text AS product_id, location_id::text AS location_id, bucket::text AS bucket, quantity
    FROM stock_balances
    WHERE (product_id, location_id, bucket) IN (${tuples})
    ORDER BY product_id, location_id, bucket
    FOR UPDATE`;
  const before = new Map(current.map((r) => [`${r.product_id}|${r.location_id}|${r.bucket}`, new Decimal(r.quantity.toString())]));
  const mode = req.negativeCheck ?? "POLICY";
  const policy = mode === "POLICY" ? await loadNegativePolicy(tx, org) : null;
  const warnings: StockIssue[] = [];
  for (const l of lines) {
    if (l.quantity.gte(0)) continue;
    const have = before.get(`${l.productId}|${l.locationId}|${l.bucket}`) ?? new Decimal(0);
    const after = have.plus(l.quantity);
    if (after.gte(0)) continue;
    const p = products.get(l.productId)!;
    const loc = locations.get(l.locationId)!;
    const text = `${productLabel(p)} an Lagerplatz ${loc.code}: ${BUCKET_LABELS[l.bucket]} ${fmt(have)} ${p.unitName}, benötigt ${fmt(l.quantity.abs())}`;
    if (l.bucket !== "UNRESTRICTED" || mode === "STRICT" || policy === "BLOCK") {
      throw new InsufficientStockError(`Nicht genügend Bestand. ${text}.`, { productId: p.id, locationId: loc.id, bucket: l.bucket, available: have.toFixed(3), requested: l.quantity.abs().toFixed(3) });
    }
    if (mode === "POLICY" && policy === "WARN") {
      warnings.push({ code: "NEGATIVE_STOCK", message: `Negativer Bestand: ${text}, neuer Bestand ${fmt(after)} ${p.unitName}.` });
    }
  }

  const posting = await tx.stockPosting.create({
    data: {
      organizationId: org,
      type: req.type,
      idempotencyKey: req.idempotencyKey,
      requestHash: requestHash(req),
      sourceType: req.sourceType,
      sourceId: req.sourceId ?? null,
      reason: req.reason ?? null,
      note: req.note ?? null,
      reversalOfId: req.reversalOfId ?? null,
      warnings: warnings as unknown as Prisma.InputJsonValue,
      postedAt: req.now,
      createdById: req.actor.userId,
      createdByName: req.actor.userName,
    },
  });
  await tx.stockMovement.createMany({
    data: lines.map((l, i) => ({
      organizationId: org,
      postingId: posting.id,
      lineNo: i + 1,
      productId: l.productId,
      locationId: l.locationId,
      bucket: l.bucket,
      quantity: l.quantity.toFixed(3),
      postedAt: req.now,
    })),
  });
  return { postingId: posting.id, replayed: false, warnings };
}

function fmt(d: Decimal): string {
  return Number(d.toFixed(3)).toLocaleString("de-DE", { maximumFractionDigits: 3 });
}

function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

async function replay(organizationId: string, idempotencyKey: string, hash: string): Promise<PostingResult | null> {
  const existing = await db.stockPosting.findUnique({ where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } } });
  if (!existing) return null;
  if (existing.requestHash !== hash) {
    throw new ConflictError("Dieser Vorgang wurde bereits mit anderen Daten gebucht (gleicher Idempotenzschlüssel). Bitte die Eingabe neu starten.", {
      reason: "IDEMPOTENCY_MISMATCH",
      postingId: existing.id,
    });
  }
  return { postingId: existing.id, replayed: true, warnings: existing.warnings as unknown as StockIssue[] };
}

/**
 * Bucht in einer eigenen Transaktion. Wiederholte Aufrufe mit demselben Idempotenzschlüssel
 * (z. B. Doppelklick, Netzwerk-Wiederholung, Scanner sendet zweimal) ergeben genau einen Beleg.
 * `extra` läuft in derselben Transaktion nach der Buchung (z. B. Reservierung anlegen).
 */
export async function postStock(req: PostingRequest, extra?: (tx: Tx, result: PostingResult) => Promise<void>): Promise<PostingResult> {
  const hash = requestHash(req);
  const previous = await replay(req.organizationId, req.idempotencyKey, hash);
  if (previous) return previous;
  try {
    return await db.$transaction(async (tx) => {
      const r = await postStockTx(tx, req);
      if (extra) await extra(tx, r);
      return r;
    }, TX_OPTIONS);
  } catch (e) {
    if (isUniqueViolation(e)) {
      const again = await replay(req.organizationId, req.idempotencyKey, hash);
      if (again) return again;
    }
    throw e;
  }
}

export { TX_OPTIONS };
