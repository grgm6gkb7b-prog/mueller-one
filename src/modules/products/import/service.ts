import { createHash } from "node:crypto";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { hasPermission, requirePermission } from "@/server/authz/guard";
import { ConflictError, NotFoundError, ValidationError } from "@/server/errors";
import { normalizeBarcode } from "../gtin";
import { PRODUCT_FIELD_LABELS } from "../labels";
import { crossFieldErrors, productFieldsSchema, zodToFieldErrors, type ProductFields } from "../schema";
import {
  buildSnapshot,
  diffSnapshots,
  findProductsByArticleNumbers,
  insertProduct,
  loadLookups,
  resolveRefsFromLookups,
  toProductFields,
  updateProductTx,
  type Lookups,
  type ProductWithDetails,
  type ResolvedRefs,
  type ServiceContext,
} from "../service";
import {
  ASSORTMENT_IMPORT_VALUES,
  PRODUCT_IMPORT_FIELDS,
  STATUS_IMPORT_VALUES,
  normalizeHeader,
  suggestMapping,
  type ImportMapping,
} from "./mapping";
import { parseImportFile } from "./parse";

type Tx = Prisma.TransactionClient;

export type ImportBatchSummary = {
  id: string;
  fileName: string;
  status: string;
  mode: string;
  totalRows: number;
  validRows: number;
  errorRows: number;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  createdAt: string;
  validatedAt: string | null;
  committedAt: string | null;
  errorMessage: string | null;
};

export type RowResult = {
  rowNumber: number;
  status: "VALID" | "ERROR" | "SKIPPED" | "CREATED" | "UPDATED";
  action: "CREATE" | "UPDATE" | "SKIP" | null;
  articleNumber: string | null;
  name: string | null;
  errors: string[];
  warnings: string[];
};

function toSummary(b: Prisma.ImportBatchGetPayload<object>): ImportBatchSummary {
  return {
    id: b.id,
    fileName: b.fileName,
    status: b.status,
    mode: b.mode,
    totalRows: b.totalRows,
    validRows: b.validRows,
    errorRows: b.errorRows,
    createdCount: b.createdCount,
    updatedCount: b.updatedCount,
    skippedCount: b.skippedCount,
    createdAt: b.createdAt.toISOString(),
    validatedAt: b.validatedAt?.toISOString() ?? null,
    committedAt: b.committedAt?.toISOString() ?? null,
    errorMessage: b.errorMessage,
  };
}

// ─────────────────────────────────────────────────────────────
// 1. Hochladen
// ─────────────────────────────────────────────────────────────

export async function createImportBatch(ctx: ServiceContext, fileName: string, buffer: Uint8Array) {
  requirePermission(ctx, "product.import");
  const table = await parseImportFile(fileName, buffer);
  const sha256 = createHash("sha256").update(buffer).digest("hex");

  const previous = await db.importBatch.findFirst({
    where: { organizationId: ctx.organizationId, fileSha256: sha256, status: "COMMITTED" },
    orderBy: { committedAt: "desc" },
  });

  const batch = await db.$transaction(async (tx) => {
    const created = await tx.importBatch.create({
      data: {
        organizationId: ctx.organizationId,
        fileName: fileName.slice(0, 255),
        fileSha256: sha256,
        headers: table.headers,
        totalRows: table.rows.length,
        createdById: ctx.userId,
      },
    });
    for (let i = 0; i < table.rows.length; i += 1000) {
      await tx.importBatchRow.createMany({
        data: table.rows.slice(i, i + 1000).map((raw, j) => ({ batchId: created.id, rowNumber: i + j + 1, raw })),
      });
    }
    return created;
  });

  return {
    batch: toSummary(batch),
    headers: table.headers,
    suggestedMapping: suggestMapping(table.headers),
    preview: table.rows.slice(0, 10),
    duplicateOf: previous ? { id: previous.id, committedAt: previous.committedAt?.toISOString() ?? null } : null,
  };
}

// ─────────────────────────────────────────────────────────────
// 2. Prüfen (Testimport ohne Produktivbuchung)
// ─────────────────────────────────────────────────────────────

export const validateRequestSchema = z.object({
  mapping: z.record(z.string(), z.string()),
  mode: z.enum(["CREATE_ONLY", "UPSERT"]).default("UPSERT"),
});

type EvaluatedRow = RowResult & {
  fields?: ProductFields;
  refs?: ResolvedRefs;
  existing?: ProductWithDetails;
};

function cleanMapping(mapping: ImportMapping, headers: string[]): ImportMapping {
  const known = new Set(PRODUCT_IMPORT_FIELDS.map((f) => f.key));
  const result: ImportMapping = {};
  const errors: string[] = [];
  for (const [field, header] of Object.entries(mapping)) {
    if (!header) continue;
    if (!known.has(field)) errors.push(`Unbekanntes Zielfeld „${field}“.`);
    else if (!headers.includes(header)) errors.push(`Spalte „${header}“ existiert nicht in der Datei.`);
    else result[field] = header;
  }
  for (const f of PRODUCT_IMPORT_FIELDS.filter((f) => f.required)) {
    if (!result[f.key]) errors.push(`Pflichtfeld „${f.label}“ ist keiner Spalte zugeordnet.`);
  }
  if (errors.length) throw new ValidationError("Die Spaltenzuordnung ist unvollständig.", { mapping: errors });
  return result;
}

/** Wandelt eine Importzeile in Artikelfelder um. Bei bestehenden Artikeln werden nur gefüllte Zellen übernommen. */
function rowToCandidate(
  raw: Record<string, string>,
  mapping: ImportMapping,
  lookups: Lookups,
  existing: ProductWithDetails | undefined,
): { candidate: Record<string, unknown>; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const val = (key: string) => {
    const header = mapping[key];
    const v = header ? (raw[header] ?? "").trim() : "";
    return v === "" ? undefined : v;
  };

  const base: Record<string, unknown> = existing
    ? { ...toProductFields(existing) }
    : { status: "DRAFT", assortmentType: "CORE", additionalBarcodes: [], suppliers: [] };

  const direct = [
    "articleNumber", "name", "shortDescription", "longDescription", "brand", "manufacturer",
    "manufacturerArticleNumber", "purchaseUnitFactor", "packagingQuantity", "season", "minStock",
    "safetyStock", "targetStock", "replenishmentDays", "defaultLocation",
  ];
  for (const key of direct) {
    const v = val(key);
    if (v !== undefined) base[key] = v;
  }
  const gtin = val("gtin");
  if (gtin !== undefined) base.gtin = normalizeBarcode(gtin);
  const more = val("additionalBarcodes");
  if (more !== undefined) base.additionalBarcodes = more.split(/[;,|\s]+/).filter(Boolean);

  const byCode = <T extends { id: string }>(list: T[], pick: (x: T) => string, code: string | undefined, field: string, label: string) => {
    if (code === undefined) return;
    const hit = list.find((x) => pick(x).toLowerCase() === code.toLowerCase());
    if (!hit) errors.push(`${label} „${code}“ ist unbekannt.`);
    else base[field] = hit.id;
  };
  byCode(lookups.categories, (c) => c.code, val("categoryCode"), "categoryId", "Warengruppe");
  byCode(lookups.taxCodes, (t) => t.key, val("taxCodeKey"), "taxCodeId", "Steuerschlüssel");
  byCode(lookups.units, (u) => u.code, val("baseUnitCode"), "baseUnitId", "Basiseinheit");
  byCode(lookups.units, (u) => u.code, val("salesUnitCode"), "salesUnitId", "Verkaufseinheit");
  byCode(lookups.units, (u) => u.code, val("purchaseUnitCode"), "purchaseUnitId", "Einkaufseinheit");

  if (!base.baseUnitId) {
    const stk = lookups.units.find((u) => u.code === "STK");
    if (stk) {
      base.baseUnitId = stk.id;
      warnings.push("Keine Basiseinheit angegeben – „STK“ wird verwendet.");
    }
  }

  const status = val("status");
  if (status !== undefined) {
    const mapped = STATUS_IMPORT_VALUES[normalizeHeader(status)];
    if (!mapped) errors.push(`Status „${status}“ ist unbekannt.`);
    else base.status = mapped;
  }
  const assortment = val("assortmentType");
  if (assortment !== undefined) {
    const mapped = ASSORTMENT_IMPORT_VALUES[normalizeHeader(assortment)];
    if (!mapped) errors.push(`Sortimentsart „${assortment}“ ist unbekannt.`);
    else base.assortmentType = mapped;
  }

  const supplierNumber = val("supplierNumber");
  const supplierArticleNumber = val("supplierArticleNumber");
  const price = val("listPurchasePrice");
  if (supplierNumber !== undefined) {
    const supplier = lookups.suppliers.find((s) => s.supplierNumber.toLowerCase() === supplierNumber.toLowerCase());
    if (!supplier) {
      errors.push(`Lieferant „${supplierNumber}“ ist unbekannt.`);
    } else {
      const list = [...((base.suppliers as ProductFields["suppliers"]) ?? [])];
      const idx = list.findIndex((s) => s.supplierId === supplier.id);
      const entry = idx >= 0 ? { ...list[idx] } : { supplierId: supplier.id, supplierArticleNumber: null, isPreferred: list.length === 0, listPurchasePrice: null, minOrderQuantity: null, leadTimeDays: null };
      if (supplierArticleNumber !== undefined) entry.supplierArticleNumber = supplierArticleNumber;
      if (price !== undefined) entry.listPurchasePrice = price;
      if (idx >= 0) list[idx] = entry;
      else list.push(entry);
      base.suppliers = list;
    }
  } else if (supplierArticleNumber !== undefined || price !== undefined) {
    warnings.push("Lieferantenartikelnummer/EK ohne Lieferantennummer werden ignoriert.");
  }

  return { candidate: base, errors, warnings };
}

function labelErrors(fieldErrors: Record<string, string[]>): string[] {
  return Object.entries(fieldErrors).flatMap(([field, msgs]) => {
    const label = PRODUCT_FIELD_LABELS[field.split(".")[0]] ?? field;
    return msgs.map((m) => `${label}: ${m}`);
  });
}

async function evaluateRows(
  client: Tx | typeof db,
  ctx: ServiceContext,
  rows: { rowNumber: number; raw: Record<string, string> }[],
  mapping: ImportMapping,
  mode: "CREATE_ONLY" | "UPSERT",
): Promise<EvaluatedRow[]> {
  const lookups = await loadLookups(ctx.organizationId, client);
  const numberHeader = mapping.articleNumber;
  const numbers = Array.from(new Set(rows.map((r) => (r.raw[numberHeader] ?? "").trim()).filter(Boolean)));
  const existingList: ProductWithDetails[] = [];
  for (let i = 0; i < numbers.length; i += 1000) {
    existingList.push(...(await findProductsByArticleNumbers(client, ctx.organizationId, numbers.slice(i, i + 1000))));
  }
  const existingByNumber = new Map(existingList.map((p) => [p.articleNumber, p]));

  // Erster Durchlauf: Kandidaten bauen und Barcodes sammeln
  const prepared = rows.map((row) => {
    const articleNumber = (row.raw[numberHeader] ?? "").trim();
    const existing = existingByNumber.get(articleNumber);
    return { row, articleNumber, existing, ...rowToCandidate(row.raw, mapping, lookups, existing) };
  });

  const allCodes = new Set<string>();
  for (const p of prepared) {
    const c = p.candidate as { gtin?: string | null; additionalBarcodes?: string[] };
    if (c.gtin) allCodes.add(c.gtin);
    (c.additionalBarcodes ?? []).forEach((b) => allCodes.add(normalizeBarcode(b)));
  }
  const owners = new Map<string, { productId: string; articleNumber: string }>();
  const codeList = [...allCodes];
  for (let i = 0; i < codeList.length; i += 1000) {
    const found = await client.productBarcode.findMany({
      where: { organizationId: ctx.organizationId, code: { in: codeList.slice(i, i + 1000) } },
      include: { product: { select: { articleNumber: true } } },
    });
    found.forEach((b) => owners.set(b.code, { productId: b.productId, articleNumber: b.product.articleNumber }));
  }

  const seenNumbers = new Map<string, number>();
  const seenCodes = new Map<string, number>();
  const results: EvaluatedRow[] = [];

  for (const p of prepared) {
    const errors = [...p.errors];
    const warnings = [...p.warnings];
    const base: RowResult = {
      rowNumber: p.row.rowNumber,
      status: "ERROR",
      action: null,
      articleNumber: p.articleNumber || null,
      name: (p.candidate.name as string | undefined) ?? null,
      errors,
      warnings,
    };

    if (p.articleNumber) {
      const firstRow = seenNumbers.get(p.articleNumber);
      if (firstRow) errors.push(`Artikelnummer kommt in der Datei mehrfach vor (zuerst in Zeile ${firstRow}).`);
      else seenNumbers.set(p.articleNumber, p.row.rowNumber);
    }

    const parsed = productFieldsSchema.safeParse(p.candidate);
    if (!parsed.success) {
      errors.push(...labelErrors(zodToFieldErrors(parsed.error)));
      results.push(base);
      continue;
    }
    const fields = parsed.data;
    errors.push(...labelErrors(crossFieldErrors(fields)));
    const { refs, errors: refErrors } = resolveRefsFromLookups(lookups, fields);
    errors.push(...labelErrors(refErrors));

    for (const code of [fields.gtin, ...fields.additionalBarcodes].filter((c): c is string => !!c)) {
      const owner = owners.get(code);
      if (owner && owner.productId !== p.existing?.id) {
        errors.push(`Barcode ${code} ist bereits Artikel ${owner.articleNumber} zugeordnet.`);
      }
      const firstRow = seenCodes.get(code);
      if (firstRow && firstRow !== p.row.rowNumber) errors.push(`Barcode ${code} kommt in der Datei mehrfach vor (zuerst in Zeile ${firstRow}).`);
      else seenCodes.set(code, p.row.rowNumber);
    }

    if (p.existing) {
      if (mode === "CREATE_ONLY") {
        results.push({ ...base, status: "SKIPPED", action: "SKIP", errors: [], warnings: ["Artikel existiert bereits – wird übersprungen (nur Neuanlage)."] });
        continue;
      }
      if (!hasPermission(ctx, "product.update")) errors.push("Keine Berechtigung, bestehende Artikel zu ändern.");
      if (p.existing.status !== fields.status && !hasPermission(ctx, "product.status")) {
        errors.push("Keine Berechtigung, den Sortimentsstatus zu ändern.");
      }
    } else {
      if (!hasPermission(ctx, "product.create")) errors.push("Keine Berechtigung, Artikel anzulegen.");
      if (fields.status !== "DRAFT" && fields.status !== "ACTIVE") errors.push("Neue Artikel können nur „In Anlage“ oder „Aktiv“ angelegt werden.");
    }

    if (errors.length || !refs) {
      results.push(base);
      continue;
    }

    if (p.existing) {
      const before = buildSnapshot(toProductFields(p.existing), resolveRefsFromLookups(lookups, toProductFields(p.existing)).refs ?? refs);
      const changes = diffSnapshots(before, buildSnapshot(fields, refs));
      if (Object.keys(changes).length === 0) {
        results.push({ ...base, status: "SKIPPED", action: "SKIP", warnings: [...warnings, "Keine Änderungen gegenüber dem Bestand."] });
        continue;
      }
      results.push({ ...base, status: "VALID", action: "UPDATE", fields, refs, existing: p.existing });
    } else {
      results.push({ ...base, status: "VALID", action: "CREATE", fields, refs });
    }
  }
  return results;
}

async function loadBatch(ctx: ServiceContext, batchId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(batchId)) throw new NotFoundError("Import nicht gefunden.");
  const batch = await db.importBatch.findFirst({ where: { id: batchId, organizationId: ctx.organizationId } });
  if (!batch) throw new NotFoundError("Import nicht gefunden.");
  return batch;
}

function publicRow(r: EvaluatedRow): RowResult {
  return { rowNumber: r.rowNumber, status: r.status, action: r.action, articleNumber: r.articleNumber, name: r.name, errors: r.errors, warnings: r.warnings };
}

export async function validateImportBatch(ctx: ServiceContext, batchId: string, input: unknown) {
  requirePermission(ctx, "product.import");
  const parsedInput = validateRequestSchema.safeParse(input);
  if (!parsedInput.success) throw new ValidationError("Ungültige Anfrage.", zodToFieldErrors(parsedInput.error));
  const batch = await loadBatch(ctx, batchId);
  if (batch.status !== "UPLOADED" && batch.status !== "VALIDATED") {
    throw new ConflictError("Dieser Import wurde bereits übernommen und kann nicht erneut geprüft werden.");
  }
  const mapping = cleanMapping(parsedInput.data.mapping, batch.headers as string[]);
  const rows = await db.importBatchRow.findMany({ where: { batchId }, orderBy: { rowNumber: "asc" } });
  const results = await evaluateRows(db, ctx, rows.map((r) => ({ rowNumber: r.rowNumber, raw: r.raw as Record<string, string> })), mapping, parsedInput.data.mode);

  const counts = {
    validRows: results.filter((r) => r.status === "VALID").length,
    errorRows: results.filter((r) => r.status === "ERROR").length,
    skippedCount: results.filter((r) => r.status === "SKIPPED").length,
  };

  const updated = await db.$transaction(async (tx) => {
    for (const r of results) {
      await tx.importBatchRow.update({
        where: { batchId_rowNumber: { batchId, rowNumber: r.rowNumber } },
        data: { status: r.status, action: r.action, errors: r.errors, warnings: r.warnings, productId: r.existing?.id ?? null },
      });
    }
    return tx.importBatch.update({
      where: { id: batchId },
      data: { status: "VALIDATED", mapping, mode: parsedInput.data.mode, validatedAt: new Date(), ...counts, createdCount: 0, updatedCount: 0 },
    });
  }, { timeout: 120_000 });

  return {
    batch: toSummary(updated),
    toCreate: results.filter((r) => r.action === "CREATE" && r.status === "VALID").length,
    toUpdate: results.filter((r) => r.action === "UPDATE" && r.status === "VALID").length,
    rows: [...results.filter((r) => r.status === "ERROR"), ...results.filter((r) => r.status !== "ERROR")].slice(0, 500).map(publicRow),
  };
}

// ─────────────────────────────────────────────────────────────
// 3. Übernehmen (idempotent)
// ─────────────────────────────────────────────────────────────

/**
 * Übernimmt einen geprüften Import. Der Statuswechsel VALIDATED → COMMITTING erfolgt atomar,
 * sodass ein doppelt abgeschickter Auftrag nicht zu doppelten Anlagen führt.
 * Die Zeilen werden unmittelbar vor dem Schreiben erneut geprüft (Daten können sich seit
 * der Prüfung geändert haben). Fehlerhafte Zeilen werden nicht übernommen.
 */
export async function commitImportBatch(ctx: ServiceContext, batchId: string) {
  requirePermission(ctx, "product.import");
  const batch = await loadBatch(ctx, batchId);
  const lock = await db.importBatch.updateMany({ where: { id: batchId, organizationId: ctx.organizationId, status: "VALIDATED" }, data: { status: "COMMITTING" } });
  if (lock.count === 0) {
    if (batch.status === "COMMITTED" || batch.status === "COMMITTING") {
      throw new ConflictError("Dieser Import wurde bereits übernommen.", { batch: toSummary(batch) });
    }
    throw new ConflictError("Der Import muss vor der Übernahme geprüft werden.");
  }

  try {
    const rows = await db.importBatchRow.findMany({ where: { batchId }, orderBy: { rowNumber: "asc" } });
    const result = await db.$transaction(
      async (tx) => {
        const evaluated = await evaluateRows(tx, ctx, rows.map((r) => ({ rowNumber: r.rowNumber, raw: r.raw as Record<string, string> })), batch.mapping as ImportMapping, batch.mode);
        let created = 0;
        let updatedCount = 0;
        for (const r of evaluated) {
          let productId: string | null = r.existing?.id ?? null;
          if (r.status === "VALID" && r.action === "CREATE") {
            productId = await insertProduct(tx, ctx, r.fields!, r.refs!, { importBatchId: batchId });
            r.status = "CREATED";
            created++;
          } else if (r.status === "VALID" && r.action === "UPDATE") {
            await updateProductTx(tx, ctx, r.existing!, r.existing!.version, r.fields!, r.refs!, { importBatchId: batchId });
            r.status = "UPDATED";
            updatedCount++;
          }
          await tx.importBatchRow.update({
            where: { batchId_rowNumber: { batchId, rowNumber: r.rowNumber } },
            data: { status: r.status, action: r.action, errors: r.errors, warnings: r.warnings, productId },
          });
        }
        return tx.importBatch.update({
          where: { id: batchId },
          data: {
            status: "COMMITTED",
            committedAt: new Date(),
            committedById: ctx.userId,
            createdCount: created,
            updatedCount,
            skippedCount: evaluated.filter((r) => r.status === "SKIPPED").length,
            errorRows: evaluated.filter((r) => r.status === "ERROR").length,
            validRows: created + updatedCount,
          },
        });
      },
      { timeout: 300_000, maxWait: 10_000 },
    );
    return { batch: toSummary(result) };
  } catch (error) {
    // Bei Fehlern wird die Transaktion vollständig zurückgerollt; der Import kann erneut geprüft werden.
    await db.importBatch.update({
      where: { id: batchId },
      data: { status: "VALIDATED", errorMessage: error instanceof Error ? error.message.slice(0, 500) : "Unbekannter Fehler" },
    });
    throw error;
  }
}

export async function listImportBatches(ctx: ServiceContext): Promise<ImportBatchSummary[]> {
  requirePermission(ctx, "product.import");
  const batches = await db.importBatch.findMany({ where: { organizationId: ctx.organizationId }, orderBy: { createdAt: "desc" }, take: 50 });
  return batches.map(toSummary);
}

export async function getImportBatch(ctx: ServiceContext, batchId: string) {
  requirePermission(ctx, "product.import");
  const batch = await loadBatch(ctx, batchId);
  const rows = await db.importBatchRow.findMany({
    where: { batchId },
    orderBy: { rowNumber: "asc" },
    take: 500,
  });
  return {
    batch: toSummary(batch),
    headers: batch.headers as string[],
    mapping: (batch.mapping as ImportMapping | null) ?? suggestMapping(batch.headers as string[]),
    rows: rows.map((r) => ({
      rowNumber: r.rowNumber,
      status: r.status,
      action: r.action,
      articleNumber: (r.raw as Record<string, string>)[(batch.mapping as ImportMapping | null)?.articleNumber ?? ""] ?? null,
      errors: r.errors as string[],
      warnings: r.warnings as string[],
    })),
  };
}
