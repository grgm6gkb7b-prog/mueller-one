import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission, type AuthContext } from "@/server/authz/guard";
import { ConflictError, NotFoundError, ValidationError } from "@/server/errors";
import { zodToFieldErrors } from "@/modules/products/schema";
import { buildLabelData, listContext, loadPriceLists, pricingProductInclude, resolvePrices } from "@/modules/pricing/data";
import { defaultLayout, labelDataSchema, labelLayoutSchema, type LabelData, type LabelLayout } from "./layout";
import { imageSize, renderLabelsPdf, type PdfLogo } from "./pdf";
import { jobActionSchema, jobCreateSchema, jobItemsSchema, templateCreateSchema, templateUpdateSchema } from "./schema";

export type LabelContext = Pick<AuthContext, "userId" | "userName" | "organizationId" | "permissions">;
type Clock = { now?: Date };

const MAX_LOGO_BYTES = 200 * 1024;
const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

function parse<T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: import("zod").ZodError } }, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", zodToFieldErrors(r.error));
  return r.data;
}

function decodeLogo(dataUrl: string): { bytes: Buffer; mime: string } {
  const [, b64] = dataUrl.split(",");
  const bytes = Buffer.from(b64, "base64");
  if (bytes.length > MAX_LOGO_BYTES) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { logo: ["Das Logo darf höchstens 200 KB groß sein."] });
  const info = imageSize(bytes);
  if (!info) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { logo: ["Die Datei ist kein gültiges PNG- oder JPEG-Bild."] });
  return { bytes, mime: info.mime };
}

function toPdfLogo(bytes: Uint8Array | null): PdfLogo {
  if (!bytes) return null;
  const buf = Buffer.from(bytes);
  const info = imageSize(buf);
  return info ? { bytes: buf, width: info.width, height: info.height } : null;
}

// ─────────────────────────────────────────────────────────────
// Vorlagen
// ─────────────────────────────────────────────────────────────

export type TemplateSummary = { id: string; name: string; description: string | null; isActive: boolean; currentVersion: number; updatedAt: string; format: string };

function formatText(layout: LabelLayout) {
  const f = layout.format;
  return f.kind === "SHEET" ? `${f.columns} × ${f.rows} je Bogen, ${f.labelWidthMm} × ${f.labelHeightMm} mm` : `Einzeletikett ${f.labelWidthMm} × ${f.labelHeightMm} mm`;
}

export async function listTemplates(ctx: LabelContext, opts: { includeInactive?: boolean } = {}): Promise<TemplateSummary[]> {
  requirePermission(ctx, "label.print");
  const templates = await db.labelTemplate.findMany({
    where: { organizationId: ctx.organizationId, ...(opts.includeInactive ? {} : { isActive: true }) },
    orderBy: { name: "asc" },
    include: { versions: { orderBy: { version: "desc" }, take: 1 } },
  });
  return templates.map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description,
    isActive: t.isActive,
    currentVersion: t.currentVersion,
    updatedAt: t.updatedAt.toISOString(),
    format: t.versions[0] ? formatText(labelLayoutSchema.parse(t.versions[0].layout)) : "–",
  }));
}

export type TemplateDetail = {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  currentVersion: number;
  layout: LabelLayout;
  logoDataUrl: string | null;
  versions: { version: number; createdAt: string; createdByName: string; changeNote: string | null }[];
};

export async function getTemplate(ctx: LabelContext, id: string): Promise<TemplateDetail> {
  requirePermission(ctx, "label.print");
  if (!isUuid(id)) throw new NotFoundError("Vorlage nicht gefunden.");
  const t = await db.labelTemplate.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { versions: { orderBy: { version: "desc" } } } });
  if (!t) throw new NotFoundError("Vorlage nicht gefunden.");
  const current = t.versions.find((v) => v.version === t.currentVersion)!;
  return {
    id: t.id,
    name: t.name,
    description: t.description,
    isActive: t.isActive,
    currentVersion: t.currentVersion,
    layout: labelLayoutSchema.parse(current.layout),
    logoDataUrl: current.logo ? `data:${current.logoMimeType};base64,${Buffer.from(current.logo).toString("base64")}` : null,
    versions: t.versions.map((v) => ({ version: v.version, createdAt: v.createdAt.toISOString(), createdByName: v.createdByName, changeNote: v.changeNote })),
  };
}

export async function createTemplate(ctx: LabelContext, input: unknown): Promise<TemplateDetail> {
  requirePermission(ctx, "label.design");
  const v = parse(templateCreateSchema, input);
  const logo = typeof v.logo === "string" && v.logo !== "keep" ? decodeLogo(v.logo) : null;
  const exists = await db.labelTemplate.findFirst({ where: { organizationId: ctx.organizationId, name: v.name } });
  if (exists) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { name: ["Eine Vorlage mit diesem Namen existiert bereits."] });
  const id = await db.$transaction(async (tx) => {
    const t = await tx.labelTemplate.create({ data: { organizationId: ctx.organizationId, name: v.name, description: v.description, currentVersion: 1 } });
    await tx.labelTemplateVersion.create({
      data: { templateId: t.id, version: 1, layout: v.layout as unknown as Prisma.InputJsonValue, logo: logo ? new Uint8Array(logo.bytes) : null, logoMimeType: logo?.mime ?? null, changeNote: "Angelegt", createdById: ctx.userId, createdByName: ctx.userName },
    });
    await tx.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "LabelTemplate", entityId: t.id, action: "CREATE", changes: { name: v.name }, userId: ctx.userId, userName: ctx.userName } });
    return t.id;
  });
  return getTemplate(ctx, id);
}

/** Speichert eine Vorlage als neue Version. Bisherige Versionen bleiben unverändert (für Nachdrucke). */
export async function updateTemplate(ctx: LabelContext, id: string, input: unknown): Promise<TemplateDetail> {
  requirePermission(ctx, "label.design");
  const v = parse(templateUpdateSchema, input);
  if (!isUuid(id)) throw new NotFoundError("Vorlage nicht gefunden.");
  const t = await db.labelTemplate.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!t) throw new NotFoundError("Vorlage nicht gefunden.");
  if (t.currentVersion !== v.baseVersion) throw new ConflictError("Die Vorlage wurde zwischenzeitlich geändert. Bitte neu laden.", { reason: "STALE_VERSION" });
  const sameName = await db.labelTemplate.findFirst({ where: { organizationId: ctx.organizationId, name: v.name, NOT: { id } } });
  if (sameName) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { name: ["Eine Vorlage mit diesem Namen existiert bereits."] });
  const current = await db.labelTemplateVersion.findUniqueOrThrow({ where: { templateId_version: { templateId: id, version: t.currentVersion } } });
  let logo: { bytes: Uint8Array | null; mime: string | null };
  if (v.logo === "keep") logo = { bytes: current.logo, mime: current.logoMimeType };
  else if (v.logo === null) logo = { bytes: null, mime: null };
  else {
    const decoded = decodeLogo(v.logo);
    logo = { bytes: new Uint8Array(decoded.bytes), mime: decoded.mime };
  }
  await db.$transaction(async (tx) => {
    const next = t.currentVersion + 1;
    const updated = await tx.labelTemplate.updateMany({
      where: { id, currentVersion: t.currentVersion },
      data: { name: v.name, description: v.description, isActive: v.isActive, currentVersion: next },
    });
    if (updated.count === 0) throw new ConflictError("Die Vorlage wurde zwischenzeitlich geändert. Bitte neu laden.", { reason: "STALE_VERSION" });
    await tx.labelTemplateVersion.create({
      data: { templateId: id, version: next, layout: v.layout as unknown as Prisma.InputJsonValue, logo: logo.bytes ? new Uint8Array(logo.bytes) : null, logoMimeType: logo.mime, changeNote: v.changeNote, createdById: ctx.userId, createdByName: ctx.userName },
    });
    await tx.auditLog.create({
      data: { organizationId: ctx.organizationId, entityType: "LabelTemplate", entityId: id, action: "UPDATE", changes: { version: { old: t.currentVersion, new: next }, changeNote: v.changeNote }, userId: ctx.userId, userName: ctx.userName },
    });
  });
  return getTemplate(ctx, id);
}

/** Legt eine Standardvorlage an, falls die Organisation noch keine hat (Einrichtung, Seed). */
export async function ensureDefaultTemplate(organizationId: string, actor: { userId: string; userName: string }) {
  const any = await db.labelTemplate.findFirst({ where: { organizationId } });
  if (any) return any.id;
  const t = await db.labelTemplate.create({ data: { organizationId, name: "Regaletikett A4 (3 × 8)", description: "Standardvorlage für Regaletiketten auf A4-Bögen", currentVersion: 1 } });
  await db.labelTemplateVersion.create({
    data: { templateId: t.id, version: 1, layout: defaultLayout("A4_3x8") as unknown as Prisma.InputJsonValue, changeNote: "Standardvorlage", createdById: actor.userId, createdByName: actor.userName },
  });
  return t.id;
}

// ─────────────────────────────────────────────────────────────
// Druckaufträge
// ─────────────────────────────────────────────────────────────

export type JobSummary = {
  id: string;
  title: string;
  source: string;
  status: string;
  dueDate: string | null;
  overdue: boolean;
  templateName: string;
  templateVersion: number;
  priceListName: string;
  itemCount: number;
  labelCount: number;
  createdByName: string;
  createdAt: string;
  printedAt: string | null;
  printedByName: string | null;
  printCount: number;
  confirmedAt: string | null;
  confirmedByName: string | null;
};

const jobInclude = {
  templateVersion: { include: { template: true } },
  priceList: true,
  items: { select: { quantity: true } },
} satisfies Prisma.LabelPrintJobInclude;

function berlinToday(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(now);
}

function toSummary(j: Prisma.LabelPrintJobGetPayload<{ include: typeof jobInclude }>, now: Date): JobSummary {
  const due = j.dueDate ? j.dueDate.toISOString().slice(0, 10) : null;
  return {
    id: j.id,
    title: j.title,
    source: j.source,
    status: j.status,
    dueDate: due,
    overdue: due !== null && (j.status === "OPEN" || j.status === "PRINTED") && due < berlinToday(now),
    templateName: j.templateVersion.template.name,
    templateVersion: j.templateVersion.version,
    priceListName: j.priceList.name,
    itemCount: j.items.length,
    labelCount: j.items.reduce((s, i) => s + i.quantity, 0),
    createdByName: j.createdByName,
    createdAt: j.createdAt.toISOString(),
    printedAt: j.printedAt?.toISOString() ?? null,
    printedByName: j.printedByName,
    printCount: j.printCount,
    confirmedAt: j.confirmedAt?.toISOString() ?? null,
    confirmedByName: j.confirmedByName,
  };
}

export async function listJobs(ctx: LabelContext, query: { status?: string } = {}, clock: Clock = {}): Promise<JobSummary[]> {
  requirePermission(ctx, "label.print");
  const now = clock.now ?? new Date();
  const status = query.status === "ALL" ? undefined : query.status === "DONE" ? { in: ["CONFIRMED", "CANCELLED"] as ("CONFIRMED" | "CANCELLED")[] } : { in: ["OPEN", "PRINTED"] as ("OPEN" | "PRINTED")[] };
  const jobs = await db.labelPrintJob.findMany({
    where: { organizationId: ctx.organizationId, ...(status ? { status } : {}) },
    include: jobInclude,
    orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
    take: 200,
  });
  return jobs.map((j) => toSummary(j, now));
}

export type JobDetail = JobSummary & {
  templateId: string;
  layout: LabelLayout;
  logoDataUrl: string | null;
  items: { id: string; productId: string; purpose: string; quantity: number; data: LabelData }[];
};

async function loadJob(ctx: LabelContext, id: string) {
  if (!isUuid(id)) throw new NotFoundError("Druckauftrag nicht gefunden.");
  const job = await db.labelPrintJob.findFirst({
    where: { id, organizationId: ctx.organizationId },
    include: { ...jobInclude, items: { orderBy: { createdAt: "asc" } } },
  });
  if (!job) throw new NotFoundError("Druckauftrag nicht gefunden.");
  return job;
}

export async function getJob(ctx: LabelContext, id: string, clock: Clock = {}): Promise<JobDetail> {
  requirePermission(ctx, "label.print");
  const job = await loadJob(ctx, id);
  const v = job.templateVersion;
  return {
    ...toSummary(job, clock.now ?? new Date()),
    templateId: v.templateId,
    layout: labelLayoutSchema.parse(v.layout),
    logoDataUrl: v.logo ? `data:${v.logoMimeType};base64,${Buffer.from(v.logo).toString("base64")}` : null,
    items: job.items.map((i) => ({ id: i.id, productId: i.productId, purpose: i.purpose, quantity: i.quantity, data: labelDataSchema.parse(i.data) })),
  };
}

/** Etiketteninhalte für Artikel mit dem aktuell gültigen Preis; Artikel ohne Preis werden gemeldet. */
async function labelItemsFor(ctx: LabelContext, priceListId: string, productIds: string[], now: Date) {
  const { central, lists } = await loadPriceLists(ctx.organizationId);
  const list = lists.find((l) => l.id === priceListId);
  if (!list) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { priceListId: ["Preisliste existiert nicht."] });
  const products = await db.product.findMany({ where: { id: { in: productIds }, organizationId: ctx.organizationId }, include: pricingProductInclude });
  if (products.length !== new Set(productIds).size) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { productIds: ["Mindestens ein Artikel wurde nicht gefunden."] });
  const resolved = await resolvePrices(ctx.organizationId, products.map((p) => p.id), now, listContext(list, central));
  const items: { productId: string; priceId: string; data: LabelData }[] = [];
  const missing: string[] = [];
  for (const p of products) {
    const eff = resolved.get(p.id)?.effective;
    if (!eff) missing.push(p.articleNumber);
    else items.push({ productId: p.id, priceId: eff.id, data: buildLabelData(p, eff.row, list.scope === "STORE" ? list.name : null) });
  }
  return { items, missing, list };
}

export async function createJob(ctx: LabelContext, input: unknown, clock: Clock = {}): Promise<{ id: string; added: number; skipped: string[] }> {
  requirePermission(ctx, "label.print");
  const now = clock.now ?? new Date();
  const v = parse(jobCreateSchema, input);
  const template = await db.labelTemplate.findFirst({ where: { id: v.templateId, organizationId: ctx.organizationId, isActive: true } });
  if (!template) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { templateId: ["Vorlage existiert nicht oder ist inaktiv."] });
  let productIds = [...new Set(v.productIds)];
  if (v.categoryId) {
    const cat = await db.productCategory.findFirst({ where: { id: v.categoryId, organizationId: ctx.organizationId } });
    if (!cat) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { categoryId: ["Warengruppe existiert nicht."] });
    const inCat = await db.product.findMany({
      where: { organizationId: ctx.organizationId, status: { in: ["ACTIVE", "PHASE_OUT"] }, category: { OR: [{ path: cat.path }, { path: { startsWith: cat.path + "/" } }] } },
      select: { id: true },
      take: 1000,
    });
    productIds = [...new Set([...productIds, ...inCat.map((p) => p.id)])];
  }
  if (productIds.length > 1000) throw new ValidationError("Höchstens 1.000 Artikel je Druckauftrag.", { productIds: ["Zu viele Artikel."] });
  const { items, missing, list } = await labelItemsFor(ctx, v.priceListId, productIds, now);
  if (!items.length) throw new ValidationError("Für keinen der Artikel gibt es einen gültigen Verkaufspreis.", { productIds: [`Ohne Preis: ${missing.join(", ")}`] });
  const version = await db.labelTemplateVersion.findUniqueOrThrow({ where: { templateId_version: { templateId: template.id, version: template.currentVersion } } });
  const id = await db.$transaction(async (tx) => {
    const job = await tx.labelPrintJob.create({
      data: {
        organizationId: ctx.organizationId,
        title: v.title ?? `Etiketten ${new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Berlin" }).format(now)}`,
        source: "MANUAL",
        templateVersionId: version.id,
        priceListId: list.id,
        createdById: ctx.userId,
        createdByName: ctx.userName,
        createdAt: now,
      },
    });
    await tx.labelPrintJobItem.createMany({
      data: items.map((i) => ({ jobId: job.id, productId: i.productId, priceId: i.priceId, purpose: "CURRENT", quantity: v.quantity, data: i.data as unknown as Prisma.InputJsonValue })),
    });
    return job.id;
  });
  return { id, added: items.length, skipped: missing };
}

export async function addJobItems(ctx: LabelContext, jobId: string, input: unknown, clock: Clock = {}): Promise<{ added: number; skipped: string[] }> {
  requirePermission(ctx, "label.print");
  const now = clock.now ?? new Date();
  const v = parse(jobItemsSchema, input);
  const job = await loadJob(ctx, jobId);
  if (job.status !== "OPEN") throw new ConflictError("Nur offene Druckaufträge können ergänzt werden.");
  const { items, missing } = await labelItemsFor(ctx, job.priceListId, [...new Set(v.productIds)], now);
  const result = await db.labelPrintJobItem.createMany({
    data: items.map((i) => ({ jobId, productId: i.productId, priceId: i.priceId, purpose: "CURRENT", quantity: v.quantity, data: i.data as unknown as Prisma.InputJsonValue })),
    skipDuplicates: true,
  });
  return { added: result.count, skipped: missing };
}

export async function removeJobItem(ctx: LabelContext, jobId: string, itemId: string): Promise<void> {
  requirePermission(ctx, "label.print");
  const job = await loadJob(ctx, jobId);
  if (job.status !== "OPEN") throw new ConflictError("Nur aus offenen Druckaufträgen können Etiketten entfernt werden.");
  const deleted = await db.labelPrintJobItem.deleteMany({ where: { id: itemId, jobId } });
  if (deleted.count === 0) throw new NotFoundError("Etikett nicht gefunden.");
}

/** Erzeugt das PDF eines Auftrags und vermerkt den Druck (Nachdruck jederzeit möglich). */
export async function printJob(ctx: LabelContext, jobId: string, clock: Clock = {}): Promise<{ pdf: Buffer; fileName: string }> {
  requirePermission(ctx, "label.print");
  const now = clock.now ?? new Date();
  const job = await loadJob(ctx, jobId);
  if (job.status === "CANCELLED") throw new ConflictError("Der Druckauftrag ist storniert.");
  if (!job.items.length) throw new ConflictError("Der Druckauftrag enthält keine Etiketten.");
  const layout = labelLayoutSchema.parse(job.templateVersion.layout);
  const pdf = await renderLabelsPdf(
    layout,
    job.items.map((i) => ({ data: labelDataSchema.parse(i.data), quantity: i.quantity })),
    toPdfLogo(job.templateVersion.logo),
    { title: job.title },
  );
  await db.labelPrintJob.update({
    where: { id: jobId },
    data: { printCount: { increment: 1 }, printedAt: now, printedByName: ctx.userName, ...(job.status === "OPEN" ? { status: "PRINTED" } : {}) },
  });
  return { pdf, fileName: `etiketten-${job.createdAt.toISOString().slice(0, 10)}-${job.id.slice(-6)}.pdf` };
}

/** Bestätigt die Preisauszeichnung am Regal oder storniert einen Auftrag. */
export async function jobAction(ctx: LabelContext, jobId: string, input: unknown, clock: Clock = {}): Promise<JobDetail> {
  requirePermission(ctx, "label.print");
  const now = clock.now ?? new Date();
  const { action } = parse(jobActionSchema, input);
  const job = await loadJob(ctx, jobId);
  if (action === "CONFIRM") {
    if (job.status !== "PRINTED") throw new ConflictError("Bestätigen ist erst nach dem Druck möglich.");
    const r = await db.labelPrintJob.updateMany({ where: { id: jobId, status: "PRINTED" }, data: { status: "CONFIRMED", confirmedAt: now, confirmedByName: ctx.userName } });
    if (r.count === 0) throw new ConflictError("Der Auftrag wurde zwischenzeitlich geändert.");
  } else {
    if (job.status !== "OPEN" && job.status !== "PRINTED") throw new ConflictError("Der Auftrag ist bereits abgeschlossen.");
    await db.labelPrintJob.updateMany({ where: { id: jobId, status: job.status }, data: { status: "CANCELLED", cancelledAt: now, cancelledByName: ctx.userName } });
  }
  await db.auditLog.create({
    data: { organizationId: ctx.organizationId, entityType: "LabelPrintJob", entityId: jobId, action: action === "CONFIRM" ? "LABELS_CONFIRMED" : "LABELS_CANCELLED", changes: {}, userId: ctx.userId, userName: ctx.userName },
  });
  return getJob(ctx, jobId, clock);
}

/** Vorschau-PDF einer Vorlage (ungespeicherter Entwurf) mit einem Beispielartikel. */
export async function previewTemplatePdf(ctx: LabelContext, input: unknown): Promise<Buffer> {
  requirePermission(ctx, "label.print");
  const v = parse(templateCreateSchema.pick({ layout: true, logo: true }), input);
  const logo = typeof v.logo === "string" && v.logo !== "keep" ? decodeLogo(v.logo) : null;
  const pdfLogo = logo ? toPdfLogo(new Uint8Array(logo.bytes)) : null;
  return renderLabelsPdf(v.layout, SAMPLE_LABELS.map((data) => ({ data, quantity: 1 })), pdfLogo, { title: "Vorschau" });
}

export const SAMPLE_LABELS: LabelData[] = [
  { productId: "beispiel-1", articleNumber: "500001", name: "Zement CEM II 32,5 R, 25 kg (Beispiel)", gtin: "2900000000018", unitLabel: "Sack", grossPrice: "7.79", basePriceText: "1 kg = 0,31 €", isPromotion: false, validFrom: null, validTo: null, priceListName: null },
  { productId: "beispiel-2", articleNumber: "100001", name: "Akku-Bohrschrauber 18 V, 2 Akkus (Beispiel)", gtin: "2900000000025", unitLabel: "Stück", grossPrice: "129.00", basePriceText: null, isPromotion: true, validFrom: null, validTo: "2026-12-31T23:00:00.000Z", priceListName: null },
];
