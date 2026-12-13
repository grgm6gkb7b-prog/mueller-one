import { zipSync, strToU8 } from "fflate";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { NotFoundError, ValidationError } from "@/server/errors";
import { actorOf, parse, type InventoryContext } from "@/modules/inventory/context";
import pkg from "../../../../package.json";
import { GDPDU_DTD } from "./assets";
import { buildTables, localTime, type ExportCompany, type ExportShift } from "./build";
import { indexXml, tableByFile, TABLES, toCsv } from "./format";

/**
 * DSFinV-K-Export (Digitale Schnittstelle der Finanzverwaltung für Kassensysteme, Version 2.4):
 * ZIP mit den 20 CSV-Dateien, index.xml und gdpdu-01-09-2004.dtd für die Betriebsprüfung oder
 * Kassennachschau. Exportiert werden nur abgeschlossene Tagesabschlüsse.
 */

// ─────────────────────────────────────────────────────────────
// Unternehmensdaten (Stamm_Abschluss)
// ─────────────────────────────────────────────────────────────

const opt = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v ?? null), z.string().max(max, `Maximal ${max} Zeichen erlaubt.`).nullable());
export const companySchema = z.object({
  legalName: z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string({ error: "Bitte den Firmennamen angeben." }).min(1, "Bitte den Firmennamen angeben.").max(60, "Maximal 60 Zeichen erlaubt.")),
  street: opt(60),
  postalCode: opt(10),
  city: opt(62),
  country: z.preprocess((v) => (typeof v === "string" ? v.trim().toUpperCase() || "DEU" : v ?? "DEU"), z.string().regex(/^[A-Z]{3}$/, "Bitte den Ländercode mit drei Buchstaben angeben, z. B. DEU.")),
  taxNumber: opt(20),
  vatId: z.preprocess((v) => (typeof v === "string" ? v.replace(/\s/g, "").toUpperCase() || null : v ?? null), z.string().regex(/^[A-Z]{2}[0-9A-Z]{2,13}$/, "Bitte eine gültige USt-IdNr. angeben, z. B. DE123456789.").nullable()),
});
export type CompanyView = z.infer<typeof companySchema> & { name: string; complete: boolean };

const companyView = (o: { name: string; legalName: string | null; street: string | null; postalCode: string | null; city: string | null; country: string; taxNumber: string | null; vatId: string | null }): CompanyView => ({
  name: o.name,
  legalName: o.legalName ?? o.name,
  street: o.street,
  postalCode: o.postalCode,
  city: o.city,
  country: o.country,
  taxNumber: o.taxNumber,
  vatId: o.vatId,
  complete: Boolean(o.legalName && o.street && o.postalCode && o.city && (o.taxNumber || o.vatId)),
});

export async function getCompany(ctx: InventoryContext): Promise<CompanyView> {
  requirePermission(ctx, "pos.read");
  const o = await db.organization.findUnique({ where: { id: ctx.organizationId } });
  if (!o) throw new NotFoundError("Organisation nicht gefunden.");
  return companyView(o);
}

export async function updateCompany(ctx: InventoryContext, input: unknown): Promise<CompanyView> {
  requirePermission(ctx, "pos.manage");
  const v = parse(companySchema, input);
  const o = await db.$transaction(async (tx) => {
    const o = await tx.organization.update({ where: { id: ctx.organizationId }, data: v });
    const a = actorOf(ctx);
    await tx.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "Organization", entityId: ctx.organizationId, action: "UPDATE_COMPANY", changes: v as Prisma.InputJsonValue, userId: a.userId, userName: a.userName } });
    return o;
  });
  return companyView(o);
}

// ─────────────────────────────────────────────────────────────
// Export
// ─────────────────────────────────────────────────────────────

const day = z.string({ error: "Bitte ein Datum angeben." }).regex(/^\d{4}-\d{2}-\d{2}$/, "Bitte ein Datum im Format JJJJ-MM-TT angeben.");
export const exportQuerySchema = z
  .object({ from: day, to: day, registerId: z.preprocess((v) => (v === "" || v === undefined ? null : v), z.uuid({ error: "Unbekannte Kasse." }).nullable()) })
  .refine((v) => v.from <= v.to, { message: "Das Enddatum liegt vor dem Startdatum.", path: ["to"] });

const berlinDay = (at: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
const plusDays = (s: string, n: number) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86_400_000);

const shiftInclude = {
  register: { include: { store: true } },
  receipts: {
    where: { status: { not: "OPEN" } },
    include: {
      customer: true,
      payments: { orderBy: { createdAt: "asc" } },
      lines: {
        orderBy: { lineNo: "asc" },
        include: {
          product: { select: { articleNumber: true, baseUnit: { select: { code: true } }, category: { select: { code: true, name: true } }, barcodes: { where: { isPrimary: true }, select: { code: true, type: true } } } },
          customerOrder: { select: { number: true } },
          customerReturnItem: { select: { return: { select: { number: true } } } },
        },
      },
    },
  },
} satisfies Prisma.CashShiftInclude;
type ShiftRow = Prisma.CashShiftGetPayload<{ include: typeof shiftInclude }>;

function toExportShift(s: ShiftRow): ExportShift {
  return {
    number: s.number,
    openingFloat: s.openingFloat.toString(),
    closedAt: s.closedAt!,
    countedCash: s.countedCash?.toString() ?? null,
    register: { code: s.register.code, tseClientId: s.register.tseClientId },
    store: { name: s.register.store.name, street: s.register.store.street, postalCode: s.register.store.postalCode, city: s.register.store.city, country: s.register.store.country },
    receipts: s.receipts.map((r) => ({
      number: r.number,
      kind: r.kind,
      status: r.status,
      totalGross: r.totalGross.toString(),
      note: r.note,
      voidReason: r.voidReason,
      createdAt: r.createdAt,
      completedAt: r.completedAt,
      voidedAt: r.voidedAt,
      createdById: r.createdById,
      createdByName: r.createdByName,
      customer: r.customer ? { number: r.customer.customerNumber, name: r.customer.name, type: r.customer.type, street: r.customer.street, postalCode: r.customer.postalCode, city: r.customer.city, country: r.customer.country, vatId: r.customer.vatId } : null,
      payments: r.payments.map((p) => ({ method: p.method, amount: p.amount.toString() })),
      lines: r.lines.map((l) => {
        const gtin = l.product?.barcodes.find((b) => b.type.startsWith("GTIN"))?.code ?? null;
        return {
          lineNo: l.lineNo,
          kind: l.kind,
          text: l.text,
          quantity: l.quantity.toString(),
          unitPrice: l.unitPrice.toString(),
          discountPercent: l.discountPercent.toString(),
          taxRatePercent: l.taxRatePercent.toString(),
          gross: l.gross.toString(),
          articleNumber: l.product?.articleNumber ?? null,
          gtin,
          categoryCode: l.product?.category?.code ?? null,
          categoryName: l.product?.category?.name ?? null,
          unit: l.product?.baseUnit.code ?? null,
          orderNumber: l.customerOrder?.number ?? null,
          returnNumber: l.customerReturnItem?.return.number ?? null,
        };
      }),
      tse: {
        mode: r.tseMode,
        status: r.tseStatus,
        txNumber: r.tseTxNumber,
        signatureCounter: r.tseSignatureCounter,
        signature: r.tseSignature,
        algorithm: r.tseAlgorithm,
        publicKey: r.tsePublicKey,
        serial: r.tseSerial,
        clientSerial: r.tseClientSerial,
        startAt: r.tseStartAt,
        endAt: r.tseEndAt,
        processType: r.tseProcessType,
        processData: r.tseProcessData,
        error: r.tseError,
      },
    })),
  };
}

export type ExportSummary = { shifts: number; receipts: number; simulationReceipts: number; registers: string[] };
export type ExportPreview = ExportSummary & { company: CompanyView };
export type ExportResult = ExportSummary & { fileName: string; zip: Uint8Array };

async function loadShifts(ctx: InventoryContext, input: unknown) {
  const v = parse(exportQuerySchema, input);
  if (v.registerId && !(await db.cashRegister.findFirst({ where: { id: v.registerId, organizationId: ctx.organizationId }, select: { id: true } }))) throw new NotFoundError("Kasse nicht gefunden.");
  const rows = await db.cashShift.findMany({
    where: { organizationId: ctx.organizationId, status: "CLOSED", ...(v.registerId ? { registerId: v.registerId } : {}), closedAt: { gte: plusDays(v.from, -1), lt: plusDays(v.to, 2) } },
    include: shiftInclude,
    orderBy: [{ closedAt: "asc" }],
  });
  const shifts = rows.filter((s) => s.closedAt && berlinDay(s.closedAt) >= v.from && berlinDay(s.closedAt) <= v.to).sort((a, b) => a.register.code.localeCompare(b.register.code) || a.number - b.number);
  const summary: ExportSummary = {
    shifts: shifts.length,
    receipts: shifts.reduce((n, s) => n + s.receipts.length, 0),
    simulationReceipts: shifts.reduce((n, s) => n + s.receipts.filter((r) => r.tseMode === "SIMULATION").length, 0),
    registers: [...new Set(shifts.map((s) => s.register.code))],
  };
  return { v, shifts, summary };
}

/** Vorschau: wie viele Tagesabschlüsse und Bons im Zeitraum liegen und ob Trainingsbelege dabei sind. */
export async function previewDsfinvk(ctx: InventoryContext, input: unknown): Promise<ExportPreview> {
  requirePermission(ctx, "pos.export");
  const { summary } = await loadShifts(ctx, input);
  const o = await db.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
  return { ...summary, company: companyView(o) };
}

export async function exportDsfinvk(ctx: InventoryContext, input: unknown, clock: { now?: Date } = {}): Promise<ExportResult> {
  requirePermission(ctx, "pos.export");
  const { v, shifts, summary } = await loadShifts(ctx, input);
  if (!shifts.length) throw new ValidationError("Im gewählten Zeitraum gibt es keinen Tagesabschluss.", { from: ["Kein Tagesabschluss in diesem Zeitraum."] });
  const o = await db.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
  const company = companyView(o);
  if (!company.complete) throw new ValidationError("Bitte zuerst die Unternehmensdaten vollständig erfassen (Anschrift und Steuernummer oder USt-IdNr.).");
  const exportCompany: ExportCompany = { name: company.legalName, street: company.street, postalCode: company.postalCode, city: company.city, country: company.country, taxNumber: company.taxNumber, vatId: company.vatId };
  const tables = buildTables(exportCompany, shifts.map(toExportShift), { softwareVersion: pkg.version });

  const now = clock.now ?? new Date();
  const files: Record<string, Uint8Array> = {
    "index.xml": strToU8(indexXml({ name: company.legalName, location: [company.street, [company.postalCode, company.city].filter(Boolean).join(" ")].filter(Boolean).join(", "), comment: `DSFinV-K 2.4, Kassenabschlüsse ${v.from} bis ${v.to}, erstellt ${localTime(now)} mit MÜLLER ONE ${pkg.version}` })),
    "gdpdu-01-09-2004.dtd": strToU8(GDPDU_DTD),
  };
  for (const t of TABLES) files[t.file] = strToU8(toCsv(tableByFile(t.file), tables[t.file] ?? []));
  const zip = zipSync(files, { level: 6, mtime: now });

  const a = actorOf(ctx);
  await db.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "DsfinvkExport", entityId: ctx.organizationId, action: "EXPORT", changes: { from: v.from, to: v.to, registerId: v.registerId, ...summary } as Prisma.InputJsonValue, userId: a.userId, userName: a.userName } });
  const scope = v.registerId ? `_${summary.registers[0]}` : "";
  return { ...summary, fileName: `DSFinV-K_${v.from}_${v.to}${scope}.zip`, zip };
}
