import { randomUUID } from "node:crypto";
import Decimal from "decimal.js";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { ConflictError, NotFoundError, ValidationError } from "@/server/errors";
import { actorOf, isUuid, parse, type Clock, type InventoryContext } from "@/modules/inventory/context";
import { postStockTx, TX_OPTIONS, type Actor, type StockIssue } from "@/modules/inventory/ledger";
import { nextNumber } from "@/modules/inventory/numbers";
import { checkQuantity } from "@/modules/inventory/quantity";
import { loadPriceLists, resolvePrices } from "@/modules/pricing/data";
import { suggestionText } from "@/modules/products/relations";
import { checkPayments, orderOutstanding, posLineGross, processData, shiftReport, sum, taxGroups, tseQrCode, type ShiftReport, type TaxGroup } from "./calc";
import type { PosLineKind, PosPaymentMethod, PosReceiptKind, PosReceiptStatus, TseStatus } from "./labels";
import { addToReceiptSchema, cashMovementSchema, completeSchema, lineUpdateSchema, receiptListQuerySchema, registerCreateSchema, registerUpdateSchema, shiftCloseSchema, shiftOpenSchema, voidSchema } from "./schema";
import { currentTse, type TseFinishInput } from "./tse";

/**
 * Kasse (Point of Sale) – Entscheidung E1: eigene Kasse in MÜLLER ONE mit Cloud-TSE.
 *
 * Ablauf: Kasse öffnen (Wechselgeld, Schicht) → Artikel scannen, Kundenaufträge bezahlen, Retouren
 * erstatten → bar und/oder mit Karte bezahlen → Bon. Einlagen und Entnahmen sind eigene Belege.
 * Tagesabschluss (Z-Bon) mit gezähltem Bargeld und Differenz schließt die Schicht.
 *
 * - Jeder Bon ist ein TSE-Vorgang: Start beim Anlegen, Ende beim Abschluss oder Abbruch. Fällt die
 *   TSE aus, wird weiter kassiert und der Ausfall auf dem Bon vermerkt.
 * - Artikel buchen beim Abschluss eine Verkaufsbuchung (SALE, Quelle „PosReceipt“, idempotent).
 * - Kundenaufträge werden nur bezahlt: die Ware wird bei der Ausgabe gebucht (A28), nie an der Kasse.
 * - Kundenretouren werden nur erstattet: die Ware ist mit der Retoure schon eingebucht (A34). Jede
 *   Retourenposition wird höchstens einmal erstattet (eindeutiger Index).
 * - Bons, Positionen, Zahlungen und abgeschlossene Schichten sind unveränderlich (Datenbank-Trigger).
 */

type Tx = Prisma.TransactionClient;
type Client = Tx | typeof db;
const PAYABLE_ORDER = ["CONFIRMED", "READY", "PARTIALLY_DELIVERED", "COMPLETED", "CLOSED", "CANCELLED"];
const NOT_SELLABLE: Record<string, string> = { BLOCKED: "ist gesperrt", DRAFT: "ist noch in Anlage und nicht freigegeben" };
const money = (v: Decimal.Value) => Number(new Decimal(v).toFixed(2)).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
const address = (a: { street: string | null; postalCode: string | null; city: string | null }) =>
  [a.street, [a.postalCode, a.city].filter(Boolean).join(" ")].filter((x): x is string => Boolean(x && x.trim()));

const audit = (client: Client, organizationId: string, actor: Actor, entityType: string, id: string, action: string, changes: Record<string, unknown> = {}) =>
  client.auditLog.create({ data: { organizationId, entityType, entityId: id, action, changes: changes as Prisma.InputJsonValue, userId: actor.userId, userName: actor.userName } });

function isUnique(e: unknown, index?: string): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2002") return false;
  if (!index) return true;
  return JSON.stringify(e.meta ?? {}).includes(index) || String(e.message).includes(index);
}

// ─────────────────────────────────────────────────────────────
// Kassen
// ─────────────────────────────────────────────────────────────

export type RegisterView = {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  tseClientId: string;
  store: { id: string; code: string; name: string };
  location: { id: string; code: string } | null;
  openShift: { id: string; number: number; openedAt: string; openedByName: string } | null;
};

const registerInclude = { store: true, location: true, shifts: { where: { status: "OPEN" }, take: 1 } } satisfies Prisma.CashRegisterInclude;
type RegisterRow = Prisma.CashRegisterGetPayload<{ include: typeof registerInclude }>;

function registerView(r: RegisterRow): RegisterView {
  const s = r.shifts[0];
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    isActive: r.isActive,
    tseClientId: r.tseClientId,
    store: { id: r.store.id, code: r.store.code, name: r.store.name },
    location: r.location ? { id: r.location.id, code: r.location.code } : null,
    openShift: s ? { id: s.id, number: s.number, openedAt: s.openedAt.toISOString(), openedByName: s.openedByName } : null,
  };
}

async function loadRegister(organizationId: string, id: string, client: Client = db): Promise<RegisterRow> {
  if (!isUuid(id)) throw new NotFoundError("Kasse nicht gefunden.");
  const r = await client.cashRegister.findFirst({ where: { id, organizationId }, include: registerInclude });
  if (!r) throw new NotFoundError("Kasse nicht gefunden.");
  return r;
}

export async function listRegisters(ctx: InventoryContext): Promise<RegisterView[]> {
  requirePermission(ctx, "pos.read");
  const rows = await db.cashRegister.findMany({ where: { organizationId: ctx.organizationId }, include: registerInclude, orderBy: [{ isActive: "desc" }, { code: "asc" }] });
  return rows.map(registerView);
}

export async function getRegister(ctx: InventoryContext, id: string): Promise<RegisterView> {
  requirePermission(ctx, "pos.read");
  return registerView(await loadRegister(ctx.organizationId, id));
}

async function assertLocation(organizationId: string, storeId: string, locationId: string | null) {
  if (!locationId) return;
  const l = await db.warehouseLocation.findFirst({ where: { id: locationId, isActive: true, warehouse: { storeId, store: { organizationId } } } });
  if (!l) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { locationId: ["Lagerplatz gehört nicht zum Markt der Kasse oder ist deaktiviert."] });
}

export async function createRegister(ctx: InventoryContext, input: unknown): Promise<RegisterView> {
  requirePermission(ctx, "pos.manage");
  const v = parse(registerCreateSchema, input);
  const store = await db.store.findFirst({ where: { id: v.storeId, organizationId: ctx.organizationId, isActive: true } });
  if (!store) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { storeId: ["Markt nicht gefunden oder deaktiviert."] });
  await assertLocation(ctx.organizationId, store.id, v.locationId);
  try {
    const r = await db.$transaction(async (tx) => {
      const r = await tx.cashRegister.create({ data: { organizationId: ctx.organizationId, storeId: store.id, code: v.code, name: v.name, locationId: v.locationId, tseClientId: randomUUID() } });
      await audit(tx, ctx.organizationId, actorOf(ctx), "CashRegister", r.id, "CREATE", { code: v.code, name: v.name, store: store.code });
      return r;
    });
    return getRegister(ctx, r.id);
  } catch (e) {
    if (isUnique(e)) throw new ValidationError(`Die Kassennummer ${v.code} ist bereits vergeben.`, { code: [`Die Kassennummer ${v.code} ist bereits vergeben.`] });
    throw e;
  }
}

export async function updateRegister(ctx: InventoryContext, id: string, input: unknown): Promise<RegisterView> {
  requirePermission(ctx, "pos.manage");
  const v = parse(registerUpdateSchema, input);
  const r = await loadRegister(ctx.organizationId, id);
  if (!v.isActive && r.shifts.length) throw new ConflictError(`Kasse ${r.code} ist geöffnet. Bitte zuerst den Tagesabschluss machen.`);
  await assertLocation(ctx.organizationId, r.storeId, v.locationId);
  await db.$transaction(async (tx) => {
    await tx.cashRegister.update({ where: { id }, data: { name: v.name, locationId: v.locationId, isActive: v.isActive } });
    await audit(tx, ctx.organizationId, actorOf(ctx), "CashRegister", id, "UPDATE", { name: v.name, locationId: v.locationId, isActive: v.isActive });
  });
  return getRegister(ctx, id);
}

// ─────────────────────────────────────────────────────────────
// Bons: Ansicht
// ─────────────────────────────────────────────────────────────

const receiptInclude = {
  register: { include: { store: true } },
  shift: { select: { id: true, number: true } },
  customer: { select: { id: true, customerNumber: true, name: true } },
  lines: {
    orderBy: { lineNo: "asc" },
    include: {
      product: { select: { articleNumber: true, name: true, baseUnit: { select: { code: true, decimals: true } } } },
      customerOrder: { select: { id: true, number: true } },
      customerReturnItem: { select: { id: true, lineNo: true, return: { select: { id: true, number: true } } } },
    },
  },
  payments: { orderBy: { createdAt: "asc" } },
} satisfies Prisma.PosReceiptInclude;
type ReceiptRow = Prisma.PosReceiptGetPayload<{ include: typeof receiptInclude }>;

export type ReceiptLineView = {
  id: string;
  lineNo: number;
  kind: PosLineKind;
  text: string;
  articleNumber: string | null;
  unit: string | null;
  decimals: number;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  taxRatePercent: string;
  gross: string;
  order: { id: string; number: string } | null;
  customerReturn: { id: string; number: string } | null;
};

export type ReceiptView = {
  id: string;
  number: string;
  kind: PosReceiptKind;
  status: PosReceiptStatus;
  register: { id: string; code: string; name: string };
  store: { id: string; code: string; name: string; addressLines: string[] };
  organizationName: string;
  shift: { id: string; number: number };
  customer: { id: string; customerNumber: string; name: string } | null;
  lines: ReceiptLineView[];
  total: string;
  taxGroups: TaxGroup[];
  payments: { id: string; method: PosPaymentMethod; amount: string; tendered: string | null }[];
  changeGiven: string | null;
  note: string | null;
  postingId: string | null;
  createdAt: string;
  createdByName: string;
  completedAt: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  tse: {
    mode: string;
    status: TseStatus;
    txId: string;
    txNumber: number | null;
    signatureCounter: number | null;
    signature: string | null;
    algorithm: string | null;
    publicKey: string | null;
    serial: string | null;
    clientSerial: string | null;
    startAt: string | null;
    endAt: string | null;
    processType: string | null;
    processData: string | null;
    error: string | null;
    qrCode: string | null;
  };
};

async function receiptView(r: ReceiptRow): Promise<ReceiptView> {
  const org = await db.organization.findUnique({ where: { id: r.organizationId }, select: { name: true } });
  const lines: ReceiptLineView[] = r.lines.map((l) => ({
    id: l.id,
    lineNo: l.lineNo,
    kind: l.kind,
    text: l.text,
    articleNumber: l.product?.articleNumber ?? null,
    unit: l.product?.baseUnit.code ?? null,
    decimals: l.product?.baseUnit.decimals ?? 0,
    quantity: l.quantity.toFixed(3),
    unitPrice: l.unitPrice.toFixed(4),
    discountPercent: l.discountPercent.toFixed(2),
    taxRatePercent: l.taxRatePercent.toFixed(2),
    gross: l.gross.toFixed(2),
    order: l.customerOrder ? { id: l.customerOrder.id, number: l.customerOrder.number } : null,
    customerReturn: l.customerReturnItem ? { id: l.customerReturnItem.return.id, number: l.customerReturnItem.return.number } : null,
  }));
  const total = r.status === "OPEN" ? sum(lines.map((l) => l.gross)) : r.totalGross.toFixed(2);
  return {
    id: r.id,
    number: r.number,
    kind: r.kind,
    status: r.status,
    register: { id: r.register.id, code: r.register.code, name: r.register.name },
    store: { id: r.register.store.id, code: r.register.store.code, name: r.register.store.name, addressLines: address(r.register.store) },
    organizationName: org?.name ?? "",
    shift: { id: r.shift.id, number: r.shift.number },
    customer: r.customer,
    lines,
    total,
    taxGroups: taxGroups(lines),
    payments: r.payments.map((p) => ({ id: p.id, method: p.method, amount: p.amount.toFixed(2), tendered: p.tendered?.toFixed(2) ?? null })),
    changeGiven: r.changeGiven?.toFixed(2) ?? null,
    note: r.note,
    postingId: r.postingId,
    createdAt: r.createdAt.toISOString(),
    createdByName: r.createdByName,
    completedAt: r.completedAt?.toISOString() ?? null,
    voidedAt: r.voidedAt?.toISOString() ?? null,
    voidReason: r.voidReason,
    tse: {
      mode: r.tseMode,
      status: r.tseStatus,
      txId: r.tseTxId,
      txNumber: r.tseTxNumber,
      signatureCounter: r.tseSignatureCounter,
      signature: r.tseSignature,
      algorithm: r.tseAlgorithm,
      publicKey: r.tsePublicKey,
      serial: r.tseSerial,
      clientSerial: r.tseClientSerial,
      startAt: r.tseStartAt?.toISOString() ?? null,
      endAt: r.tseEndAt?.toISOString() ?? null,
      processType: r.tseProcessType,
      processData: r.tseProcessData,
      error: r.tseError,
      qrCode: tseQrCode({ clientSerial: r.tseClientSerial, processType: r.tseProcessType, processData: r.tseProcessData, txNumber: r.tseTxNumber, signatureCounter: r.tseSignatureCounter, startAt: r.tseStartAt, endAt: r.tseEndAt, algorithm: r.tseAlgorithm, signature: r.tseSignature, publicKey: r.tsePublicKey }),
    },
  };
}

async function loadReceipt(organizationId: string, id: string, client: Client = db): Promise<ReceiptRow> {
  if (!isUuid(id)) throw new NotFoundError("Kassenbon nicht gefunden.");
  const r = await client.posReceipt.findFirst({ where: { id, organizationId }, include: receiptInclude });
  if (!r) throw new NotFoundError("Kassenbon nicht gefunden.");
  return r;
}

export async function getReceipt(ctx: InventoryContext, id: string): Promise<ReceiptView> {
  requirePermission(ctx, "pos.read");
  return receiptView(await loadReceipt(ctx.organizationId, id));
}

export type ReceiptSummary = { id: string; number: string; kind: PosReceiptKind; status: PosReceiptStatus; registerCode: string; shiftNumber: number; total: string; lines: number; payments: string; customerName: string | null; createdByName: string; createdAt: string; completedAt: string | null; tseStatus: TseStatus; tseMode: string };

export async function listReceipts(ctx: InventoryContext, rawQuery: unknown = {}): Promise<ReceiptSummary[]> {
  requirePermission(ctx, "pos.read");
  const q = parse(receiptListQuerySchema, rawQuery);
  const rows = await db.posReceipt.findMany({
    where: {
      organizationId: ctx.organizationId,
      ...(q.registerId ? { registerId: q.registerId } : {}),
      ...(q.shiftId ? { shiftId: q.shiftId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.q ? { OR: [{ number: { contains: q.q, mode: "insensitive" } }, { customer: { name: { contains: q.q, mode: "insensitive" } } }] } : {}),
    },
    include: { register: { select: { code: true } }, shift: { select: { number: true } }, customer: { select: { name: true } }, payments: true, _count: { select: { lines: true } } },
    orderBy: [{ createdAt: "desc" }, { number: "desc" }],
    take: q.limit,
  });
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    kind: r.kind,
    status: r.status,
    registerCode: r.register.code,
    shiftNumber: r.shift.number,
    total: r.kind === "SALE" ? r.totalGross.toFixed(2) : sum(r.payments.map((p) => p.amount.toString())),
    lines: r._count.lines,
    payments: r.payments.map((p) => (p.method === "CASH" ? "Bar" : "Karte")).filter((x, i, a) => a.indexOf(x) === i).join(", "),
    customerName: r.customer?.name ?? null,
    createdByName: r.createdByName,
    createdAt: r.createdAt.toISOString(),
    completedAt: r.completedAt?.toISOString() ?? null,
    tseStatus: r.tseStatus,
    tseMode: r.tseMode,
  }));
}

// ─────────────────────────────────────────────────────────────
// Schichten
// ─────────────────────────────────────────────────────────────

export type ShiftView = {
  id: string;
  number: number;
  status: "OPEN" | "CLOSED";
  register: { id: string; code: string; name: string; storeName: string };
  openingFloat: string;
  openedAt: string;
  openedByName: string;
  closedAt: string | null;
  closedByName: string | null;
  expectedCash: string;
  countedCash: string | null;
  difference: string | null;
  closeNote: string | null;
  report: ShiftReport;
  receipts: ReceiptSummary[];
};

async function shiftReceipts(client: Client, shiftId: string) {
  return client.posReceipt.findMany({ where: { shiftId }, include: { lines: { select: { kind: true, gross: true, taxRatePercent: true } }, payments: { select: { method: true, amount: true } } }, orderBy: { createdAt: "asc" } });
}

function reportOf(openingFloat: Prisma.Decimal, rows: Awaited<ReturnType<typeof shiftReceipts>>): ShiftReport {
  return shiftReport(
    openingFloat.toString(),
    rows.map((r) => ({
      kind: r.kind,
      status: r.status,
      totalGross: r.totalGross.toString(),
      tseFailed: r.tseStatus === "FAILED",
      lines: r.lines.map((l) => ({ kind: l.kind, gross: l.gross.toString(), taxRatePercent: l.taxRatePercent.toString() })),
      payments: r.payments.map((p) => ({ method: p.method, amount: p.amount.toString() })),
    })),
  );
}

export async function getShift(ctx: InventoryContext, id: string): Promise<ShiftView> {
  requirePermission(ctx, "pos.read");
  if (!isUuid(id)) throw new NotFoundError("Kassenschicht nicht gefunden.");
  const s = await db.cashShift.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { register: { include: { store: true } } } });
  if (!s) throw new NotFoundError("Kassenschicht nicht gefunden.");
  const report = s.status === "CLOSED" && s.report ? (s.report as unknown as ShiftReport) : reportOf(s.openingFloat, await shiftReceipts(db, id));
  return {
    id: s.id,
    number: s.number,
    status: s.status,
    register: { id: s.register.id, code: s.register.code, name: s.register.name, storeName: s.register.store.name },
    openingFloat: s.openingFloat.toFixed(2),
    openedAt: s.openedAt.toISOString(),
    openedByName: s.openedByName,
    closedAt: s.closedAt?.toISOString() ?? null,
    closedByName: s.closedByName,
    expectedCash: s.expectedCash?.toFixed(2) ?? report.expectedCash,
    countedCash: s.countedCash?.toFixed(2) ?? null,
    difference: s.difference?.toFixed(2) ?? null,
    closeNote: s.closeNote,
    report,
    receipts: await listReceipts(ctx, { shiftId: id, limit: 500 }),
  };
}

export async function listShifts(ctx: InventoryContext, registerId?: string | null) {
  requirePermission(ctx, "pos.read");
  const rows = await db.cashShift.findMany({
    where: { organizationId: ctx.organizationId, ...(registerId && isUuid(registerId) ? { registerId } : {}) },
    include: { register: { select: { code: true } } },
    orderBy: { openedAt: "desc" },
    take: 100,
  });
  return rows.map((s) => ({ id: s.id, number: s.number, status: s.status, registerCode: s.register.code, openedAt: s.openedAt.toISOString(), openedByName: s.openedByName, closedAt: s.closedAt?.toISOString() ?? null, closedByName: s.closedByName, difference: s.difference?.toFixed(2) ?? null, salesGross: (s.report as unknown as ShiftReport | null)?.salesGross ?? null }));
}

export async function openShift(ctx: InventoryContext, registerId: string, input: unknown, clock: Clock = {}): Promise<ShiftView> {
  requirePermission(ctx, "pos.sell");
  const now = clock.now ?? new Date();
  const v = parse(shiftOpenSchema, input);
  const r = await loadRegister(ctx.organizationId, registerId);
  if (!r.isActive) throw new ConflictError(`Kasse ${r.code} ist deaktiviert.`);
  if (r.shifts.length) throw new ConflictError(`Kasse ${r.code} ist bereits geöffnet (Schicht ${r.shifts[0].number}).`, { shiftId: r.shifts[0].id });
  try {
    const s = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM cash_registers WHERE id = ${registerId}::uuid FOR UPDATE`;
      const last = await tx.cashShift.aggregate({ where: { registerId }, _max: { number: true } });
      const s = await tx.cashShift.create({ data: { organizationId: ctx.organizationId, registerId, number: (last._max.number ?? 0) + 1, openingFloat: v.openingFloat, openedAt: now, openedById: ctx.userId, openedByName: ctx.userName } });
      await audit(tx, ctx.organizationId, actorOf(ctx), "CashShift", s.id, "OPEN", { register: r.code, number: s.number, openingFloat: v.openingFloat });
      // Anfangsbestand als eigener, TSE-signierter Vorgang (DSFinV-K: Anfangsbestand, AVTransfer)
      let floatReceiptId: string | null = null;
      if (!new Decimal(v.openingFloat).isZero()) {
        const n = await nextNumber(tx, ctx.organizationId, `POS-${registerId}`);
        const amount = new Decimal(v.openingFloat).toFixed(2);
        const fr = await tx.posReceipt.create({
          data: { organizationId: ctx.organizationId, registerId, shiftId: s.id, number: `${r.code}-${String(n).padStart(6, "0")}`, kind: "OPENING_FLOAT", totalGross: amount, note: "Wechselgeld beim Öffnen der Kasse", createdAt: now, createdById: ctx.userId, createdByName: ctx.userName, tseMode: currentTseMode(), tseStatus: "STARTED", tseTxId: randomUUID() },
        });
        await tx.posPayment.create({ data: { receiptId: fr.id, method: "CASH", amount, createdAt: now } });
        await tx.posReceipt.update({ where: { id: fr.id }, data: { status: "COMPLETED", completedAt: now, tseProcessType: "Kassenbeleg-V1", tseProcessData: processData("AVTransfer", [], [{ method: "CASH", amount }]) } });
        floatReceiptId = fr.id;
      }
      return { ...s, floatReceiptId };
    });
    if (s.floatReceiptId) await signCashReceipt(ctx.organizationId, s.floatReceiptId, "TRANSFER");
    return getShift(ctx, s.id);
  } catch (e) {
    if (isUnique(e)) throw new ConflictError(`Kasse ${r.code} wurde soeben geöffnet. Bitte neu laden.`);
    throw e;
  }
}

/** Tagesabschluss (Z-Bon): Soll aus den Belegen, Ist gezählt, Differenz. Danach ist die Schicht unveränderlich. */
export async function closeShift(ctx: InventoryContext, id: string, input: unknown, clock: Clock = {}): Promise<ShiftView> {
  requirePermission(ctx, "pos.sell");
  const now = clock.now ?? new Date();
  const v = parse(shiftCloseSchema, input);
  if (!isUuid(id)) throw new NotFoundError("Kassenschicht nicht gefunden.");
  let differenceReceiptId: string | null = null;
  await db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM cash_shifts WHERE id = ${id}::uuid AND organization_id = ${ctx.organizationId}::uuid FOR UPDATE`;
    if (!rows.length) throw new NotFoundError("Kassenschicht nicht gefunden.");
    const s = await tx.cashShift.findUniqueOrThrow({ where: { id } });
    if (s.status === "CLOSED") throw new ConflictError(`Der Tagesabschluss (Z-Bon ${s.number}) ist bereits erstellt.`);
    const receipts = await shiftReceipts(tx, id);
    if (receipts.some((r) => r.status === "OPEN")) throw new ConflictError("Es ist noch ein Bon in Erfassung. Bitte zuerst abschließen oder abbrechen.");
    const report = reportOf(s.openingFloat, receipts);
    const difference = new Decimal(v.countedCash).minus(report.expectedCash).toFixed(2);
    // Kassendifferenz als eigener, TSE-signierter Vorgang (DSFinV-K: DifferenzSollIst, AVSonstiger)
    if (!new Decimal(difference).isZero()) {
      const register = await tx.cashRegister.findUniqueOrThrow({ where: { id: s.registerId }, select: { code: true } });
      const n = await nextNumber(tx, ctx.organizationId, `POS-${s.registerId}`);
      const r = await tx.posReceipt.create({
        data: { organizationId: ctx.organizationId, registerId: s.registerId, shiftId: id, number: `${register.code}-${String(n).padStart(6, "0")}`, kind: "CASH_DIFFERENCE", totalGross: difference, note: v.note ?? "Kassendifferenz beim Tagesabschluss", createdAt: now, createdById: ctx.userId, createdByName: ctx.userName, tseMode: currentTseMode(), tseStatus: "STARTED", tseTxId: randomUUID() },
      });
      await tx.posPayment.create({ data: { receiptId: r.id, method: "CASH", amount: difference, createdAt: now } });
      await tx.posReceipt.update({ where: { id: r.id }, data: { status: "COMPLETED", completedAt: now, tseProcessType: "Kassenbeleg-V1", tseProcessData: processData("AVSonstiger", [], [{ method: "CASH", amount: difference }]) } });
      differenceReceiptId = r.id;
    }
    await tx.cashShift.update({ where: { id }, data: { status: "CLOSED", closedAt: now, closedByName: ctx.userName, expectedCash: report.expectedCash, countedCash: v.countedCash, difference, closeNote: v.note, report: report as unknown as Prisma.InputJsonValue } });
    await audit(tx, ctx.organizationId, actorOf(ctx), "CashShift", id, "CLOSE", { number: s.number, expectedCash: report.expectedCash, countedCash: v.countedCash, difference, salesGross: report.salesGross });
  }, TX_OPTIONS);
  if (differenceReceiptId) await signCashReceipt(ctx.organizationId, differenceReceiptId, "OTHER");
  return getShift(ctx, id);
}

async function openShiftOf(client: Client, registerId: string) {
  return client.cashShift.findFirst({ where: { registerId, status: "OPEN" } });
}

// ─────────────────────────────────────────────────────────────
// TSE
// ─────────────────────────────────────────────────────────────

/** Startet den TSE-Vorgang eines neuen Bons. Ein Ausfall wird vermerkt, das Kassieren geht weiter. */
async function startTse(organizationId: string, receiptId: string, clientId: string, txId: string) {
  try {
    const tse = currentTse();
    const s = await tse.start({ organizationId, clientId, txId });
    await db.posReceipt.update({ where: { id: receiptId }, data: { tseTxNumber: s.txNumber, tseStartAt: s.startAt } });
  } catch (e) {
    await db.posReceipt.update({ where: { id: receiptId }, data: { tseStatus: "FAILED", tseError: tseErrorText(e) } });
  }
}

/** Beendet den TSE-Vorgang (Abschluss, Abbruch, Einlage/Entnahme) und trägt die Signatur nach. */
async function finishTse(organizationId: string, receiptId: string, input: Omit<TseFinishInput, "organizationId" | "txId" | "clientId">) {
  const r = await db.posReceipt.findUniqueOrThrow({ where: { id: receiptId }, include: { register: { select: { tseClientId: true } } } });
  if (r.tseStatus !== "PENDING") return;
  try {
    const f = await currentTse().finish({ ...input, organizationId, txId: r.tseTxId, clientId: r.register.tseClientId });
    await db.posReceipt.update({
      where: { id: receiptId },
      data: { tseStatus: "SIGNED", tseTxNumber: f.txNumber, tseSignatureCounter: f.signatureCounter, tseSignature: f.signature, tseAlgorithm: f.algorithm, tsePublicKey: f.publicKey, tseSerial: f.serial, tseClientSerial: f.clientSerial, tseStartAt: f.startAt, tseEndAt: f.endAt },
    });
  } catch (e) {
    await db.posReceipt.update({ where: { id: receiptId }, data: { tseStatus: "FAILED", tseError: tseErrorText(e) } });
  }
}

const tseErrorText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 500);

// ─────────────────────────────────────────────────────────────
// Bon erfassen
// ─────────────────────────────────────────────────────────────

export type TerminalView = { register: RegisterView; shift: ShiftView | null; receipt: ReceiptView | null };

/** Kassenansicht: Kasse, offene Schicht und Bon in Erfassung */
export async function getTerminal(ctx: InventoryContext, registerId: string): Promise<TerminalView> {
  requirePermission(ctx, "pos.read");
  const register = await getRegister(ctx, registerId);
  const shift = register.openShift ? await getShift(ctx, register.openShift.id) : null;
  const open = await db.posReceipt.findFirst({ where: { registerId, status: "OPEN" }, select: { id: true } });
  return { register, shift, receipt: open ? await getReceipt(ctx, open.id) : null };
}

/** Liefert den offenen Bon der Kasse oder legt einen neuen an (mit Nummer und TSE-Start). */
async function ensureOpenReceipt(ctx: InventoryContext, register: RegisterRow, now: Date): Promise<string> {
  const existing = await db.posReceipt.findFirst({ where: { registerId: register.id, status: "OPEN" }, select: { id: true } });
  if (existing) return existing.id;
  const shift = await openShiftOf(db, register.id);
  if (!shift) throw new ConflictError(`Kasse ${register.code} ist nicht geöffnet. Bitte zuerst die Kasse mit Wechselgeld öffnen.`, { reason: "NO_SHIFT" });
  const txId = randomUUID();
  const mode = currentTseMode();
  let id: string;
  try {
    id = await db.$transaction(async (tx) => {
      const n = await nextNumber(tx, ctx.organizationId, `POS-${register.id}`);
      const r = await tx.posReceipt.create({
        data: { organizationId: ctx.organizationId, registerId: register.id, shiftId: shift.id, number: `${register.code}-${String(n).padStart(6, "0")}`, kind: "SALE", createdAt: now, createdById: ctx.userId, createdByName: ctx.userName, tseMode: mode, tseStatus: "STARTED", tseTxId: txId },
      });
      return r.id;
    });
  } catch (e) {
    if (isUnique(e)) {
      const again = await db.posReceipt.findFirst({ where: { registerId: register.id, status: "OPEN" }, select: { id: true } });
      if (again) return again.id;
    }
    throw e;
  }
  await startTse(ctx.organizationId, id, register.tseClientId, txId);
  return id;
}

function currentTseMode(): "SIMULATION" | "FISKALY" {
  try {
    return currentTse().mode;
  } catch {
    return "FISKALY";
  }
}

async function nextLineNo(tx: Tx, receiptId: string) {
  const m = await tx.posReceiptLine.aggregate({ where: { receiptId }, _max: { lineNo: true } });
  return (m._max.lineNo ?? 0) + 1;
}

async function lockOpenReceipt(tx: Tx, receiptId: string) {
  const rows = await tx.$queryRaw<{ status: string }[]>`SELECT status::text AS status FROM pos_receipts WHERE id = ${receiptId}::uuid FOR UPDATE`;
  if (rows[0]?.status !== "OPEN") throw new ConflictError("Der Bon ist bereits abgeschlossen oder abgebrochen. Bitte neu laden.");
}

/** Findet einen Artikel über Barcode (GTIN/EAN) oder Artikelnummer */
async function findProduct(organizationId: string, code: string) {
  const include = { taxCode: true, baseUnit: true } as const;
  const byBarcode = await db.productBarcode.findUnique({ where: { organizationId_code: { organizationId, code } }, select: { productId: true } });
  if (byBarcode) return db.product.findUnique({ where: { id: byBarcode.productId }, include });
  return db.product.findFirst({ where: { organizationId, articleNumber: { equals: code, mode: "insensitive" } }, include });
}

async function shelfPrice(organizationId: string, storeId: string, productId: string, at: Date) {
  const { central, lists } = await loadPriceLists(organizationId);
  const local = lists.find((l) => l.scope === "STORE" && l.storeId === storeId);
  const resolved = await resolvePrices(organizationId, [productId], at, { centralId: central.id, storeListId: local?.id ?? null });
  return resolved.get(productId)?.effective?.grossPrice ?? null;
}

/** Bezahlte Beträge je Steuersatz für Aufträge (nur abgeschlossene Bons) */
async function paidForOrders(client: Client, orderIds: string[]) {
  const rows = await client.posReceiptLine.findMany({ where: { customerOrderId: { in: orderIds }, kind: "ORDER_PAYMENT", receipt: { status: "COMPLETED" } }, select: { customerOrderId: true, taxRatePercent: true, gross: true } });
  const map = new Map<string, { taxRatePercent: string; gross: string }[]>();
  for (const r of rows) {
    const list = map.get(r.customerOrderId!) ?? [];
    list.push({ taxRatePercent: r.taxRatePercent.toString(), gross: r.gross.toString() });
    map.set(r.customerOrderId!, list);
  }
  return map;
}

async function outstandingOf(client: Client, orderId: string) {
  const o = await client.customerOrder.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
  const paid = (await paidForOrders(client, [orderId])).get(orderId) ?? [];
  return {
    order: o,
    ...orderOutstanding(
      o.status,
      o.items.map((i) => ({ quantity: i.quantity.toString(), delivered: i.deliveredQuantity.toString(), unitPrice: i.unitPrice.toString(), discountPercent: i.discountPercent.toString(), taxRatePercent: i.taxRatePercent.toString() })),
      paid,
    ),
  };
}

export type OrderPaymentStatus = { due: string; paid: string; open: string; receipts: { id: string; number: string; completedAt: string; amount: string }[] };

/** Zahlungsstand eines Kundenauftrags (für die Auftragsansicht) */
export async function orderPaymentStatus(ctx: InventoryContext, orderId: string): Promise<OrderPaymentStatus | null> {
  requirePermission(ctx, "order.read");
  if (!isUuid(orderId)) return null;
  const o = await db.customerOrder.findFirst({ where: { id: orderId, organizationId: ctx.organizationId }, select: { id: true, status: true } });
  if (!o || !PAYABLE_ORDER.includes(o.status)) return null;
  const s = await outstandingOf(db, orderId);
  const lines = await db.posReceiptLine.findMany({ where: { customerOrderId: orderId, receipt: { status: "COMPLETED" } }, include: { receipt: { select: { id: true, number: true, completedAt: true } } } });
  const byReceipt = new Map<string, { id: string; number: string; completedAt: string; amount: Decimal }>();
  for (const l of lines) {
    const e = byReceipt.get(l.receiptId) ?? { id: l.receipt.id, number: l.receipt.number, completedAt: l.receipt.completedAt!.toISOString(), amount: new Decimal(0) };
    e.amount = e.amount.plus(l.gross.toString());
    byReceipt.set(l.receiptId, e);
  }
  return { due: s.due, paid: s.paid, open: s.open, receipts: [...byReceipt.values()].map((r) => ({ ...r, amount: r.amount.toFixed(2) })) };
}

/**
 * Legt etwas auf den Bon der Kasse: einen Artikel (Barcode oder Artikelnummer, Menge), den offenen
 * Betrag eines Kundenauftrags (je Steuersatz) oder die Erstattung einer gebuchten Kundenretoure.
 */
export async function addToReceipt(ctx: InventoryContext, registerId: string, input: unknown, clock: Clock = {}): Promise<ReceiptView> {
  requirePermission(ctx, "pos.sell");
  const now = clock.now ?? new Date();
  const v = parse(addToReceiptSchema, input);
  const register = await loadRegister(ctx.organizationId, registerId);
  if (!register.isActive) throw new ConflictError(`Kasse ${register.code} ist deaktiviert.`);

  if (v.code) {
    const p = await findProduct(ctx.organizationId, v.code);
    if (!p) throw new ValidationError(`Kein Artikel zu „${v.code}“ gefunden.`, { code: ["Artikel nicht gefunden. Bitte Barcode oder Artikelnummer prüfen."] });
    if (NOT_SELLABLE[p.status]) throw new ValidationError(`${p.articleNumber} ${p.name} ${NOT_SELLABLE[p.status]} und kann nicht verkauft werden.${await suggestionText(ctx.organizationId, p.id)}`, { code: [`Artikel ${NOT_SELLABLE[p.status]}.`] });
    if (!p.taxCode) throw new ValidationError(`${p.articleNumber} ${p.name} hat keinen Steuerschlüssel. Bitte im Artikelstamm ergänzen.`, { code: ["Steuerschlüssel fehlt."] });
    const qc = checkQuantity(v.quantity, { unitDecimals: p.baseUnit.decimals, unitLabel: p.baseUnit.name });
    if (!qc.ok) throw new ValidationError(`${p.articleNumber}: ${qc.message}`, { quantity: [qc.message] });
    const price = await shelfPrice(ctx.organizationId, register.storeId, p.id, now);
    if (!price) throw new ValidationError(`${p.articleNumber} ${p.name} hat keinen gültigen Verkaufspreis im Markt ${register.store.name}.`, { code: ["Kein Verkaufspreis hinterlegt."] });
    const receiptId = await ensureOpenReceipt(ctx, register, now);
    await db.$transaction(async (tx) => {
      await lockOpenReceipt(tx, receiptId);
      const same = await tx.posReceiptLine.findFirst({ where: { receiptId, kind: "PRODUCT", productId: p.id, discountPercent: 0, unitPrice: new Decimal(price).toFixed(4) } });
      if (same) {
        const q = new Decimal(same.quantity.toString()).plus(qc.value);
        await tx.posReceiptLine.update({ where: { id: same.id }, data: { quantity: q.toFixed(3), gross: posLineGross({ kind: "PRODUCT", quantity: q, unitPrice: price.toString(), taxRatePercent: p.taxCode!.ratePercent.toString() }) } });
      } else {
        await tx.posReceiptLine.create({
          data: { receiptId, lineNo: await nextLineNo(tx, receiptId), kind: "PRODUCT", productId: p.id, text: p.name, quantity: qc.value.toFixed(3), unitPrice: new Decimal(price).toFixed(4), taxRatePercent: p.taxCode!.ratePercent, gross: posLineGross({ kind: "PRODUCT", quantity: qc.value, unitPrice: price.toString(), taxRatePercent: p.taxCode!.ratePercent.toString() }) },
        });
      }
    });
    return getReceipt(ctx, receiptId);
  }

  if (v.orderNumber) {
    const o = await db.customerOrder.findFirst({ where: { organizationId: ctx.organizationId, number: { equals: v.orderNumber, mode: "insensitive" } }, include: { customer: true } });
    if (!o) throw new ValidationError(`Kundenauftrag ${v.orderNumber} nicht gefunden.`, { orderNumber: ["Auftrag nicht gefunden."] });
    if (!PAYABLE_ORDER.includes(o.status)) throw new ValidationError(`${o.number} ist ${o.status === "QUOTE" ? "ein Angebot" : "noch nicht bestätigt"} und kann noch nicht bezahlt werden.`, { orderNumber: ["Auftrag nicht bestätigt."] });
    const s = await outstandingOf(db, o.id);
    const groups = s.groups.filter((g) => !new Decimal(g.open).isZero());
    if (!groups.length) throw new ValidationError(`Kundenauftrag ${o.number} ist bereits vollständig bezahlt.`, { orderNumber: ["Bereits bezahlt."] });
    const receiptId = await ensureOpenReceipt(ctx, register, now);
    await db.$transaction(async (tx) => {
      await lockOpenReceipt(tx, receiptId);
      if (await tx.posReceiptLine.findFirst({ where: { receiptId, customerOrderId: o.id } })) throw new ConflictError(`Kundenauftrag ${o.number} ist schon auf diesem Bon.`);
      const head = await tx.posReceipt.findUniqueOrThrow({ where: { id: receiptId }, select: { customerId: true } });
      if (!head.customerId) await tx.posReceipt.update({ where: { id: receiptId }, data: { customerId: o.customerId } });
      let lineNo = await nextLineNo(tx, receiptId);
      for (const g of groups) {
        const open = new Decimal(g.open);
        const label = open.lt(0) ? "Rückzahlung" : new Decimal(g.paid).gt(0) ? "Restzahlung" : "Zahlung";
        await tx.posReceiptLine.create({
          data: { receiptId, lineNo: lineNo++, kind: "ORDER_PAYMENT", customerOrderId: o.id, text: `${label} Kundenauftrag ${o.number} (${Number(g.ratePercent).toLocaleString("de-DE")} % USt)`, quantity: "1", unitPrice: open.abs().toFixed(4), taxRatePercent: g.ratePercent, gross: open.toFixed(2) },
        });
      }
    });
    return getReceipt(ctx, receiptId);
  }

  // Kundenretoure erstatten
  const kr = await db.customerReturn.findFirst({
    where: { organizationId: ctx.organizationId, number: { equals: v.returnNumber!, mode: "insensitive" } },
    include: { items: { orderBy: { lineNo: "asc" }, include: { product: { include: { taxCode: true } }, customerOrderItem: { select: { taxRatePercent: true } }, posReceiptLines: { where: { claimActive: true }, select: { receipt: { select: { number: true, status: true } } } } } } },
  });
  if (!kr) throw new ValidationError(`Kundenretoure ${v.returnNumber} nicht gefunden.`, { returnNumber: ["Retoure nicht gefunden."] });
  if (kr.status !== "POSTED") throw new ValidationError(`Kundenretoure ${kr.number} ist ${kr.status === "DRAFT" ? "noch nicht gebucht. Bitte zuerst an der Infotheke buchen" : "verworfen"}.`, { returnNumber: ["Retoure nicht gebucht."] });
  const claimed = kr.items.find((i) => i.posReceiptLines.length);
  if (claimed) {
    const b = claimed.posReceiptLines[0].receipt;
    throw new ConflictError(b.status === "COMPLETED" ? `Kundenretoure ${kr.number} wurde bereits mit Bon ${b.number} erstattet.` : `Kundenretoure ${kr.number} liegt bereits auf dem offenen Bon ${b.number}.`, { reason: "ALREADY_REFUNDED" });
  }
  const receiptId = await ensureOpenReceipt(ctx, register, now);
  try {
    await db.$transaction(async (tx) => {
      await lockOpenReceipt(tx, receiptId);
      const head = await tx.posReceipt.findUniqueOrThrow({ where: { id: receiptId }, select: { customerId: true } });
      if (!head.customerId && kr.customerId) await tx.posReceipt.update({ where: { id: receiptId }, data: { customerId: kr.customerId } });
      let lineNo = await nextLineNo(tx, receiptId);
      for (const i of kr.items) {
        const rate = i.customerOrderItem?.taxRatePercent ?? i.product.taxCode?.ratePercent;
        if (rate === undefined || rate === null) throw new ValidationError(`${i.product.articleNumber} hat keinen Steuerschlüssel.`, { returnNumber: ["Steuerschlüssel fehlt."] });
        await tx.posReceiptLine.create({
          data: { receiptId, lineNo: lineNo++, kind: "RETURN_REFUND", productId: i.productId, customerReturnItemId: i.id, text: `Retoure ${kr.number}: ${i.product.name}`, quantity: i.quantity, unitPrice: i.unitPrice, taxRatePercent: rate, gross: posLineGross({ kind: "RETURN_REFUND", quantity: i.quantity.toString(), unitPrice: i.unitPrice.toString(), taxRatePercent: rate.toString() }) },
        });
      }
    });
  } catch (e) {
    if (isUnique(e)) throw new ConflictError(`Kundenretoure ${kr.number} wird gerade an einer anderen Kasse erstattet.`, { reason: "ALREADY_REFUNDED" });
    throw e;
  }
  return getReceipt(ctx, receiptId);
}

/** Menge oder Rabatt einer Artikelposition ändern (nur im offenen Bon) */
export async function updateReceiptLine(ctx: InventoryContext, receiptId: string, lineId: string, input: unknown): Promise<ReceiptView> {
  requirePermission(ctx, "pos.sell");
  const v = parse(lineUpdateSchema, input);
  const r = await loadReceipt(ctx.organizationId, receiptId);
  const line = r.lines.find((l) => l.id === lineId);
  if (!line) throw new NotFoundError("Bonposition nicht gefunden.");
  if (line.kind !== "PRODUCT") throw new ConflictError("Nur Artikelpositionen sind änderbar. Auftrags- und Retourenbeträge bitte entfernen und neu hinzufügen.");
  const qc = checkQuantity(v.quantity, { unitDecimals: line.product!.baseUnit.decimals });
  if (!qc.ok) throw new ValidationError(qc.message, { quantity: [qc.message] });
  await db.$transaction(async (tx) => {
    await lockOpenReceipt(tx, receiptId);
    await tx.posReceiptLine.update({ where: { id: lineId }, data: { quantity: qc.value.toFixed(3), discountPercent: v.discountPercent, gross: posLineGross({ kind: "PRODUCT", quantity: qc.value, unitPrice: line.unitPrice.toString(), discountPercent: v.discountPercent, taxRatePercent: line.taxRatePercent.toString() }) } });
  });
  return getReceipt(ctx, receiptId);
}

export async function removeReceiptLine(ctx: InventoryContext, receiptId: string, lineId: string): Promise<ReceiptView> {
  requirePermission(ctx, "pos.sell");
  const r = await loadReceipt(ctx.organizationId, receiptId);
  if (!r.lines.some((l) => l.id === lineId)) throw new NotFoundError("Bonposition nicht gefunden.");
  await db.$transaction(async (tx) => {
    await lockOpenReceipt(tx, receiptId);
    // Auftrag: alle Steuersatz-Zeilen des Auftrags gemeinsam entfernen
    const line = r.lines.find((l) => l.id === lineId)!;
    if (line.kind === "ORDER_PAYMENT") await tx.posReceiptLine.deleteMany({ where: { receiptId, customerOrderId: line.customerOrderId } });
    else await tx.posReceiptLine.delete({ where: { id: lineId } });
  });
  return getReceipt(ctx, receiptId);
}

// ─────────────────────────────────────────────────────────────
// Abschluss und Abbruch
// ─────────────────────────────────────────────────────────────

export type CompleteResult = ReceiptView & { replayed: boolean; warnings: StockIssue[] };

/** Lagerplatz je Artikel: Standardlagerplatz im Markt, sonst Lagerplatz der Kasse, sonst erster aktiver Platz */
async function saleLocations(tx: Tx, register: { storeId: string; locationId: string | null; code: string }, products: { id: string; defaultLocation: string | null }[]) {
  const locations = await tx.warehouseLocation.findMany({ where: { isActive: true, warehouse: { storeId: register.storeId, isActive: true } }, orderBy: { code: "asc" }, select: { id: true, code: true } });
  const fallback = locations.find((l) => l.id === register.locationId) ?? locations[0];
  const map = new Map<string, string>();
  for (const p of products) {
    const l = (p.defaultLocation && locations.find((x) => x.code === p.defaultLocation)) || fallback;
    if (!l) throw new ValidationError(`Für Kasse ${register.code} ist im Markt kein aktiver Lagerplatz angelegt.`, { _form: ["Kein Lagerplatz."] });
    map.set(p.id, l.id);
  }
  return map;
}

/**
 * Schließt den Bon ab: prüft Zahlungen und offene Auftragsbeträge, bucht verkaufte Artikel aus dem
 * Bestand und holt danach die TSE-Signatur. Wiederholte Aufrufe liefern den abgeschlossenen Bon.
 */
export async function completeReceipt(ctx: InventoryContext, receiptId: string, input: unknown, clock: Clock = {}): Promise<CompleteResult> {
  requirePermission(ctx, "pos.sell");
  const now = clock.now ?? new Date();
  const v = parse(completeSchema, input);
  const r = await loadReceipt(ctx.organizationId, receiptId);
  if (r.status === "COMPLETED") return { ...(await receiptView(r)), replayed: true, warnings: [] };
  if (r.status !== "OPEN") throw new ConflictError("Der Bon wurde abgebrochen und kann nicht mehr bezahlt werden.");
  if (!r.lines.length) throw new ValidationError("Der Bon ist leer. Bitte Artikel scannen oder den Bon abbrechen.", { _form: ["Keine Positionen."] });
  const actor = actorOf(ctx);
  let warnings: StockIssue[] = [];
  let tseInput: Omit<TseFinishInput, "organizationId" | "txId" | "clientId"> | null = null;
  const done = await db.$transaction(async (tx) => {
    const head = await tx.$queryRaw<{ status: string }[]>`SELECT status::text AS status FROM pos_receipts WHERE id = ${receiptId}::uuid FOR UPDATE`;
    if (head[0]?.status === "COMPLETED") return false;
    if (head[0]?.status !== "OPEN") throw new ConflictError("Der Bon wurde zwischenzeitlich abgebrochen. Bitte neu laden.");
    const fresh = await loadReceipt(ctx.organizationId, receiptId, tx);
    const shift = await tx.cashShift.findUniqueOrThrow({ where: { id: fresh.shiftId } });
    if (shift.status !== "OPEN") throw new ConflictError("Die Kassenschicht ist bereits abgeschlossen.");

    // Auftragsbeträge gegen den aktuellen Stand prüfen (gleichzeitige Zahlung an zwei Kassen)
    const orderIds = [...new Set(fresh.lines.filter((l) => l.kind === "ORDER_PAYMENT").map((l) => l.customerOrderId!))];
    for (const orderId of orderIds.sort()) {
      await tx.$queryRaw`SELECT id FROM customer_orders WHERE id = ${orderId}::uuid FOR UPDATE`;
      const s = await outstandingOf(tx, orderId);
      const onReceipt = fresh.lines.filter((l) => l.customerOrderId === orderId);
      const mismatch = s.groups.some((g) => !new Decimal(g.open).eq(sum(onReceipt.filter((l) => new Decimal(l.taxRatePercent.toString()).eq(g.ratePercent)).map((l) => l.gross.toString()))));
      if (mismatch) throw new ConflictError(`Der offene Betrag von Kundenauftrag ${s.order.number} hat sich geändert (jetzt ${money(s.open)}). Bitte den Auftrag vom Bon entfernen und neu hinzufügen.`, { reason: "ORDER_AMOUNT_CHANGED", orderId });
    }

    const total = sum(fresh.lines.map((l) => l.gross.toString()));
    const pc = checkPayments(total, v.payments);
    if (!pc.ok) throw new ValidationError(pc.message, { payments: [pc.message] });

    // Verkaufte Artikel ausbuchen
    const productLines = fresh.lines.filter((l) => l.kind === "PRODUCT");
    let postingId: string | null = null;
    if (productLines.length) {
      const products = await tx.product.findMany({ where: { id: { in: productLines.map((l) => l.productId!) } }, select: { id: true, defaultLocation: true } });
      const locs = await saleLocations(tx, fresh.register, products);
      const posting = await postStockTx(tx, {
        organizationId: ctx.organizationId,
        type: "SALE",
        idempotencyKey: `POS-SALE:${receiptId}`,
        sourceType: "PosReceipt",
        sourceId: receiptId,
        reason: `Kassenbon ${fresh.number}`,
        lines: productLines.map((l) => ({ productId: l.productId!, locationId: locs.get(l.productId!)!, bucket: "UNRESTRICTED" as const, quantity: new Decimal(l.quantity.toString()).neg() })),
        actor,
        now,
      });
      postingId = posting.postingId;
      warnings = posting.warnings;
    }
    for (const p of pc.payments) await tx.posPayment.create({ data: { receiptId, method: p.method, amount: p.amount, tendered: p.tendered, createdAt: now } });
    const groups = taxGroups(fresh.lines.map((l) => ({ gross: l.gross.toString(), taxRatePercent: l.taxRatePercent.toString() })));
    const data = processData("Beleg", groups, pc.payments);
    await tx.posReceipt.update({
      where: { id: receiptId },
      data: { status: "COMPLETED", completedAt: now, totalGross: total, changeGiven: pc.change, postingId, tseStatus: fresh.tseStatus === "FAILED" ? "FAILED" : "PENDING", tseProcessType: "Kassenbeleg-V1", tseProcessData: data },
    });
    tseInput = { receiptType: "RECEIPT", processType: "Kassenbeleg-V1", processData: data, vat: groups.map((g) => ({ ratePercent: g.ratePercent, gross: g.gross })), payments: pc.payments.map((p) => ({ method: p.method, amount: p.amount })) };
    return true;
  }, TX_OPTIONS);
  if (done && tseInput) await finishTse(ctx.organizationId, receiptId, tseInput);
  return { ...(await getReceipt(ctx, receiptId)), replayed: !done, warnings };
}

/** Bricht den Bon ab. Er bleibt mit Nummer erhalten und wird in der TSE als Abbruch signiert. */
export async function voidReceipt(ctx: InventoryContext, receiptId: string, input: unknown, clock: Clock = {}): Promise<ReceiptView> {
  requirePermission(ctx, "pos.sell");
  const now = clock.now ?? new Date();
  const v = parse(voidSchema, input);
  const r = await loadReceipt(ctx.organizationId, receiptId);
  if (r.status === "VOIDED") return receiptView(r);
  if (r.status !== "OPEN") throw new ConflictError("Ein abgeschlossener Bon kann nicht abgebrochen werden. Zurückgebrachte Ware bitte als Kundenretoure erfassen und an der Kasse erstatten.");
  const groups = taxGroups(r.lines.map((l) => ({ gross: l.gross.toString(), taxRatePercent: l.taxRatePercent.toString() })));
  const data = processData("AVBelegabbruch", groups, []);
  const changed = await db.$transaction(async (tx) => {
    const head = await tx.$queryRaw<{ status: string }[]>`SELECT status::text AS status FROM pos_receipts WHERE id = ${receiptId}::uuid FOR UPDATE`;
    if (head[0]?.status === "VOIDED") return false;
    if (head[0]?.status !== "OPEN") throw new ConflictError("Der Bon wurde zwischenzeitlich abgeschlossen. Bitte neu laden.");
    await tx.posReceiptLine.updateMany({ where: { receiptId }, data: { claimActive: false } });
    await tx.posReceipt.update({ where: { id: receiptId }, data: { status: "VOIDED", voidedAt: now, voidReason: v.reason, totalGross: sum(groups.map((g) => g.gross)), tseStatus: r.tseStatus === "FAILED" ? "FAILED" : "PENDING", tseProcessType: "Kassenbeleg-V1", tseProcessData: data } });
    return true;
  });
  if (changed) await finishTse(ctx.organizationId, receiptId, { receiptType: "ABORT", processType: "Kassenbeleg-V1", processData: data, vat: groups.map((g) => ({ ratePercent: g.ratePercent, gross: g.gross })), payments: [] });
  return getReceipt(ctx, receiptId);
}

/** Einlage oder Entnahme (eigener, sofort abgeschlossener Beleg mit TSE-Signatur) */
/** Signiert einen bereits abgeschlossenen Geldbeleg ohne Umsatz (Anfangsbestand, Kassendifferenz) */
async function signCashReceipt(organizationId: string, id: string, receiptType: "TRANSFER" | "OTHER") {
  const r = await db.posReceipt.findUniqueOrThrow({ where: { id }, include: { register: { select: { tseClientId: true } }, payments: true } });
  await startTse(organizationId, id, r.register.tseClientId, r.tseTxId);
  const after = await db.posReceipt.findUniqueOrThrow({ where: { id }, select: { tseStatus: true } });
  if (after.tseStatus === "FAILED") return;
  await db.posReceipt.update({ where: { id }, data: { tseStatus: "PENDING" } });
  await finishTse(organizationId, id, { receiptType, processType: "Kassenbeleg-V1", processData: r.tseProcessData!, vat: [{ ratePercent: "0.00", gross: "0.00" }], payments: r.payments.map((p) => ({ method: p.method, amount: p.amount.toFixed(2) })) });
}

export async function recordCashMovement(ctx: InventoryContext, registerId: string, input: unknown, clock: Clock = {}): Promise<ReceiptView> {
  requirePermission(ctx, "pos.sell");
  const now = clock.now ?? new Date();
  const v = parse(cashMovementSchema, input);
  const register = await loadRegister(ctx.organizationId, registerId);
  const amount = v.kind === "CASH_IN" ? new Decimal(v.amount) : new Decimal(v.amount).neg();
  const txId = randomUUID();
  const mode = currentTseMode();
  const id = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM cash_registers WHERE id = ${registerId}::uuid FOR UPDATE`;
    const shift = await openShiftOf(tx, registerId);
    if (!shift) throw new ConflictError(`Kasse ${register.code} ist nicht geöffnet.`, { reason: "NO_SHIFT" });
    if (v.kind === "CASH_OUT") {
      const report = reportOf(shift.openingFloat, await shiftReceipts(tx, shift.id));
      if (new Decimal(v.amount).gt(report.expectedCash)) throw new ValidationError(`In der Kasse sind laut Beleg nur ${money(report.expectedCash)}.`, { amount: [`Höchstens ${money(report.expectedCash)}.`] });
    }
    const n = await nextNumber(tx, ctx.organizationId, `POS-${registerId}`);
    const data = processData("AVTransfer", [], [{ method: "CASH", amount: amount.toFixed(2) }]);
    const r = await tx.posReceipt.create({
      data: { organizationId: ctx.organizationId, registerId, shiftId: shift.id, number: `${register.code}-${String(n).padStart(6, "0")}`, kind: v.kind, note: v.reason, createdAt: now, createdById: ctx.userId, createdByName: ctx.userName, tseMode: mode, tseStatus: "STARTED", tseTxId: txId },
    });
    await tx.posPayment.create({ data: { receiptId: r.id, method: "CASH", amount: amount.toFixed(2), createdAt: now } });
    await tx.posReceipt.update({ where: { id: r.id }, data: { status: "COMPLETED", completedAt: now, tseProcessType: "Kassenbeleg-V1", tseProcessData: data } });
    return r.id;
  });
  await startTse(ctx.organizationId, id, register.tseClientId, txId);
  const after = await db.posReceipt.findUniqueOrThrow({ where: { id }, select: { tseStatus: true, tseProcessData: true } });
  if (after.tseStatus !== "FAILED") {
    await db.posReceipt.update({ where: { id }, data: { tseStatus: "PENDING" } });
    await finishTse(ctx.organizationId, id, { receiptType: "TRANSFER", processType: "Kassenbeleg-V1", processData: after.tseProcessData!, vat: [{ ratePercent: "0.00", gross: "0.00" }], payments: [{ method: "CASH", amount: amount.toFixed(2) }] });
  }
  return getReceipt(ctx, id);
}
