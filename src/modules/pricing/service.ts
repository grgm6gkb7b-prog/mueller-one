import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission, type AuthContext } from "@/server/authz/guard";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { zodToFieldErrors } from "@/modules/products/schema";
import { enqueuePriceLabels, removePriceLabels } from "@/modules/labels/queue";
import { compare, suggestGross } from "./calc";
import {
  costBasis,
  dec,
  effectiveParams,
  ensurePricingSetup,
  listContext,
  loadPriceLists,
  loadPricingProduct,
  loadSettings,
  resolvePrices,
  supplierCosts,
  type Candidate,
  type PriceListInfo,
  type SettingsValues,
  type SupplierCost,
  type EffectiveParams,
  type Tx,
} from "./data";
import { evaluatePrice, fmtMoney, type Evaluation, type PriceIssue } from "./evaluate";
import { activatePriceTx } from "./scheduler";
import {
  approvalDecisionSchema,
  priceProposalSchema,
  pricingParamsSchema,
  pricingSettingsSchema,
  PRICE_TYPE_LABELS,
} from "./schema";

export type PricingContext = Pick<AuthContext, "userId" | "userName" | "organizationId" | "permissions">;
export type Clock = { now?: Date };

/** Preise dürfen höchstens so weit in der Vergangenheit beginnen (Toleranz für Eingabedauer). */
const BACKDATE_TOLERANCE_MS = 5 * 60 * 1000;

function parse<T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: import("zod").ZodError } }, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", zodToFieldErrors(r.error));
  return r.data;
}

const maxDate = (a: Date, b: Date) => (a.getTime() >= b.getTime() ? a : b);

// ─────────────────────────────────────────────────────────────
// Einstellungen
// ─────────────────────────────────────────────────────────────

export async function getPricingSettings(ctx: PricingContext): Promise<SettingsValues> {
  requirePermission(ctx, "price.read");
  return loadSettings(ctx.organizationId);
}

export async function updatePricingSettings(ctx: PricingContext, input: unknown): Promise<SettingsValues> {
  requirePermission(ctx, "price.settings");
  const v = parse(pricingSettingsSchema, input);
  if (v.defaultLabelTemplateId) {
    const t = await db.labelTemplate.findFirst({ where: { id: v.defaultLabelTemplateId, organizationId: ctx.organizationId, isActive: true } });
    if (!t) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { defaultLabelTemplateId: ["Vorlage existiert nicht."] });
  }
  await ensurePricingSetup(ctx.organizationId);
  const before = await loadSettings(ctx.organizationId);
  await db.$transaction(async (tx) => {
    await tx.pricingSettings.update({
      where: { organizationId: ctx.organizationId },
      data: {
        approvalThresholdPercent: v.approvalThresholdPercent!,
        approvalAlways: v.approvalAlways,
        defaultTargetMarginPercent: v.defaultTargetMarginPercent!,
        defaultMinMarginPercent: v.defaultMinMarginPercent!,
        roundingRule: v.roundingRule,
        autoLabelJobs: v.autoLabelJobs,
        defaultLabelTemplateId: v.defaultLabelTemplateId,
        updatedById: ctx.userId,
      },
    });
    const after = await loadSettings(ctx.organizationId, tx);
    const changes: Record<string, { old: unknown; new: unknown }> = {};
    for (const k of Object.keys(after) as (keyof SettingsValues)[]) {
      if (k !== "updatedAt" && before[k] !== after[k]) changes[k] = { old: before[k], new: after[k] };
    }
    await tx.auditLog.create({
      data: { organizationId: ctx.organizationId, entityType: "PricingSettings", entityId: ctx.organizationId, action: "UPDATE", changes: changes as Prisma.InputJsonValue, userId: ctx.userId, userName: ctx.userName },
    });
  });
  return loadSettings(ctx.organizationId);
}

// ─────────────────────────────────────────────────────────────
// Preisdetails eines Artikels
// ─────────────────────────────────────────────────────────────

export type PriceHistoryEntry = {
  id: string;
  priceListId: string;
  priceListName: string;
  type: "REGULAR" | "PROMOTION";
  status: string;
  grossPrice: string;
  netPrice: string;
  taxRatePercent: string;
  validFrom: string;
  validTo: string | null;
  effectiveFrom: string | null;
  reason: string | null;
  landedCost: string | null;
  marginPercent: string | null;
  markupPercent: string | null;
  previousGrossPrice: string | null;
  warnings: PriceIssue[];
  createdByName: string;
  createdById: string;
  createdAt: string;
  activatedAt: string | null;
  approval: { id: string; status: string; decidedByName: string | null; decidedAt: string | null; comment: string | null } | null;
  /** zeitliche Einordnung relativ zu jetzt */
  phase: "PENDING" | "SCHEDULED" | "CURRENT" | "PAST" | "CLOSED";
};

export type ListPriceState = {
  list: PriceListInfo;
  effective: PriceHistoryEntry | null;
  regular: PriceHistoryEntry | null;
  promotion: PriceHistoryEntry | null;
  isLocal: boolean;
};

export type ProductPricingDetail = {
  product: {
    id: string;
    articleNumber: string;
    name: string;
    status: string;
    gtin: string | null;
    unitLabel: string;
    taxRatePercent: string | null;
    taxLabel: string | null;
    pricingVersion: number;
  };
  settings: SettingsValues;
  params: EffectiveParams;
  costs: SupplierCost[];
  basis: SupplierCost | null;
  suggestedGross: string | null;
  lists: ListPriceState[];
  currentEvaluation: Evaluation | null;
  history: PriceHistoryEntry[];
  now: string;
};

function phaseOf(p: Candidate["row"], now: Date): PriceHistoryEntry["phase"] {
  if (p.status === "PENDING_APPROVAL") return "PENDING";
  if (p.status !== "APPROVED") return "CLOSED";
  if (p.effectiveFrom! > now) return "SCHEDULED";
  if (p.validTo && p.validTo <= now) return "PAST";
  return "CURRENT";
}

function toEntry(
  p: Candidate["row"],
  lists: PriceListInfo[],
  approvals: Map<string, { id: string; status: string; decidedByName: string | null; decidedAt: Date | null; comment: string | null }>,
  now: Date,
): PriceHistoryEntry {
  const a = approvals.get(p.id);
  return {
    id: p.id,
    priceListId: p.priceListId,
    priceListName: lists.find((l) => l.id === p.priceListId)?.name ?? "–",
    type: p.type,
    status: p.status,
    grossPrice: dec(p.grossPrice)!,
    netPrice: dec(p.netPrice)!,
    taxRatePercent: dec(p.taxRatePercent)!,
    validFrom: p.validFrom.toISOString(),
    validTo: p.validTo?.toISOString() ?? null,
    effectiveFrom: p.effectiveFrom?.toISOString() ?? null,
    reason: p.reason,
    landedCost: dec(p.landedCost),
    marginPercent: dec(p.marginPercent),
    markupPercent: dec(p.markupPercent),
    previousGrossPrice: dec(p.previousGrossPrice),
    warnings: p.warnings as unknown as PriceIssue[],
    createdByName: p.createdByName,
    createdById: p.createdById,
    createdAt: p.createdAt.toISOString(),
    activatedAt: p.activatedAt?.toISOString() ?? null,
    approval: a ? { id: a.id, status: a.status, decidedByName: a.decidedByName, decidedAt: a.decidedAt?.toISOString() ?? null, comment: a.comment } : null,
    phase: phaseOf(p, now),
  };
}

export async function getProductPricing(ctx: PricingContext, productId: string, clock: Clock = {}): Promise<ProductPricingDetail> {
  requirePermission(ctx, "price.read");
  const now = clock.now ?? new Date();
  const product = await loadPricingProduct(ctx.organizationId, productId);
  const settings = await loadSettings(ctx.organizationId);
  const { central, lists } = await loadPriceLists(ctx.organizationId);
  const params = effectiveParams(product, settings);
  const costs = supplierCosts(product);
  const basis = costBasis(costs);
  const taxRate = product.taxCode ? dec(product.taxCode.ratePercent) : null;

  const rows = await db.price.findMany({ where: { organizationId: ctx.organizationId, productId }, orderBy: [{ createdAt: "desc" }], take: 500 });
  const approvals = new Map(
    (await db.approvalRequest.findMany({ where: { organizationId: ctx.organizationId, entityType: "Price", entityId: { in: rows.map((r) => r.id) } } })).map((a) => [a.entityId, a]),
  );
  const entries = new Map(rows.map((r) => [r.id, toEntry(r, lists, approvals, now)]));

  const listStates: ListPriceState[] = [];
  for (const list of lists) {
    const resolved = (await resolvePrices(ctx.organizationId, [productId], now, listContext(list, central))).get(productId)!;
    listStates.push({
      list,
      effective: resolved.effective ? entries.get(resolved.effective.id) ?? null : null,
      regular: resolved.regular ? entries.get(resolved.regular.id) ?? null : null,
      promotion: resolved.promotion ? entries.get(resolved.promotion.id) ?? null : null,
      isLocal: resolved.isLocal,
    });
  }

  const centralState = listStates.find((s) => s.list.id === central.id)!;
  const currentEvaluation =
    centralState.effective && taxRate !== null
      ? evaluatePrice({
          grossPrice: centralState.effective.grossPrice,
          taxRatePercent: taxRate,
          landedCost: basis?.cost?.landedCost ?? null,
          previousGrossPrice: null,
          targetMarginPercent: params.targetMarginPercent,
          minMarginPercent: params.minMarginPercent,
          minPriceGross: params.minPriceGross,
          approvalThresholdPercent: settings.approvalThresholdPercent,
          approvalAlways: false,
        })
      : null;

  return {
    product: {
      id: product.id,
      articleNumber: product.articleNumber,
      name: product.name,
      status: product.status,
      gtin: product.barcodes[0]?.code ?? null,
      unitLabel: (product.salesUnit ?? product.baseUnit).name,
      taxRatePercent: taxRate,
      taxLabel: product.taxCode ? `${product.taxCode.key} – ${product.taxCode.description}` : null,
      pricingVersion: product.pricing?.version ?? 0,
    },
    settings,
    params,
    costs,
    basis,
    suggestedGross: basis?.cost && taxRate !== null ? suggestGross(basis.cost.landedCost, params.targetMarginPercent, taxRate, settings.roundingRule) : null,
    lists: listStates,
    currentEvaluation,
    history: [...entries.values()],
    now: now.toISOString(),
  };
}

// ─────────────────────────────────────────────────────────────
// Kalkulationsparameter und Einkaufskonditionen
// ─────────────────────────────────────────────────────────────

export async function updatePricingParams(ctx: PricingContext, productId: string, input: unknown, expectedVersion?: number): Promise<void> {
  requirePermission(ctx, "price.manage");
  const v = parse(pricingParamsSchema, input);
  const product = await loadPricingProduct(ctx.organizationId, productId);
  const current = product.pricing?.version ?? 0;
  if (expectedVersion !== undefined && expectedVersion !== current) {
    throw new ConflictError("Die Kalkulation wurde zwischenzeitlich geändert. Bitte neu laden.", { reason: "STALE_VERSION" });
  }
  const supplierIds = new Set(product.supplierProducts.map((s) => s.supplierId));
  const unknown = v.conditions.findIndex((c) => !supplierIds.has(c.supplierId));
  if (unknown >= 0) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { [`conditions.${unknown}.supplierId`]: ["Lieferant ist dem Artikel nicht zugeordnet."] });

  const before = {
    params: { target: dec(product.pricing?.targetMarginPercent), min: dec(product.pricing?.minMarginPercent), minPrice: dec(product.pricing?.minPriceGross), content: dec(product.pricing?.contentQuantity), unit: product.pricing?.contentUnit ?? null },
    conditions: supplierCosts(product).map((c) => ({ supplierId: c.supplierId, discountPercent: c.discountPercent, freightCostAmount: c.freightCostAmount, freightCostPercent: c.freightCostPercent, backendDiscountPercent: c.backendDiscountPercent })),
  };
  const data = {
    targetMarginPercent: v.targetMarginPercent,
    minMarginPercent: v.minMarginPercent,
    minPriceGross: v.minPriceGross,
    contentQuantity: v.contentQuantity,
    contentUnit: v.contentUnit,
    updatedById: ctx.userId,
  };
  await db.$transaction(async (tx) => {
    if (product.pricing) {
      const updated = await tx.productPricing.updateMany({ where: { productId, version: current }, data: { ...data, version: { increment: 1 } } });
      if (updated.count === 0) throw new ConflictError("Die Kalkulation wurde zwischenzeitlich geändert. Bitte neu laden.", { reason: "STALE_VERSION" });
    } else {
      await tx.productPricing.create({ data: { productId, organizationId: ctx.organizationId, ...data } });
    }
    for (const c of v.conditions) {
      await tx.supplierProduct.update({
        where: { supplierId_productId: { supplierId: c.supplierId, productId } },
        data: { discountPercent: c.discountPercent, freightCostAmount: c.freightCostAmount, freightCostPercent: c.freightCostPercent, backendDiscountPercent: c.backendDiscountPercent },
      });
    }
    await tx.auditLog.create({
      data: {
        organizationId: ctx.organizationId,
        entityType: "ProductPricing",
        entityId: productId,
        action: "UPDATE",
        changes: { before, after: { params: { target: v.targetMarginPercent, min: v.minMarginPercent, minPrice: v.minPriceGross, content: v.contentQuantity, unit: v.contentUnit }, conditions: v.conditions } } as Prisma.InputJsonValue,
        userId: ctx.userId,
        userName: ctx.userName,
      },
    });
  });
}

// ─────────────────────────────────────────────────────────────
// Preisänderung beantragen
// ─────────────────────────────────────────────────────────────

export type ProposalResult = { priceId: string; status: "APPROVED" | "PENDING_APPROVAL"; evaluation: Evaluation; labelsQueued: number; effectiveFrom: string | null };

type Prepared = {
  list: PriceListInfo;
  central: PriceListInfo;
  validFrom: Date;
  validTo: Date | null;
  taxRate: string;
  evaluation: Evaluation;
  previousGross: string | null;
  landedCost: string | null;
};

/** Prüft einen Preisvorschlag vollständig, ohne zu speichern (auch für die Vorschau im Kalkulator). */
async function preparePrice(ctx: PricingContext, productId: string, input: unknown, now: Date) {
  const v = parse(priceProposalSchema, input);
  const product = await loadPricingProduct(ctx.organizationId, productId);
  const settings = await loadSettings(ctx.organizationId);
  const { central, lists } = await loadPriceLists(ctx.organizationId);
  const list = lists.find((l) => l.id === v.priceListId);
  const errors: Record<string, string[]> = {};
  if (!list) errors.priceListId = ["Preisliste existiert nicht."];
  if (product.status === "DELISTED") errors._form = ["Für ausgelistete Artikel können keine Preise angelegt werden."];
  if (!product.taxCode) errors._form = ["Dem Artikel ist kein Steuerschlüssel zugeordnet. Bitte zuerst im Artikelstamm pflegen."];

  const validFrom = v.validFrom ? new Date(v.validFrom) : now;
  if (validFrom.getTime() < now.getTime() - BACKDATE_TOLERANCE_MS) errors.validFrom = ["Preise können nicht rückwirkend geändert werden."];
  const validTo = v.validTo ? new Date(v.validTo) : null;
  if (v.type === "PROMOTION" && !validTo) errors.validTo = ["Aktionspreise benötigen ein Enddatum."];
  if (validTo && validTo <= maxDate(validFrom, now)) errors.validTo = ["Das Ende muss nach dem Beginn liegen."];
  if (v.type === "REGULAR" && validTo && list?.scope === "CENTRAL") errors.validTo = ["Zentrale Normalpreise sind unbefristet. Für befristete Preise bitte einen Aktionspreis anlegen."];
  if (Object.keys(errors).length) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", errors);

  const taxRate = dec(product.taxCode!.ratePercent)!;
  const basis = costBasis(supplierCosts(product));
  const params = effectiveParams(product, settings);
  // Vergleichsbasis: der zum Beginn gültige Normalpreis derselben Sicht (zentral bzw. Markt)
  const resolved = (await resolvePrices(ctx.organizationId, [productId], maxDate(validFrom, now), listContext(list!, central))).get(productId)!;
  const previousGross = resolved.regular ? resolved.regular.grossPrice : null;
  if (v.type === "REGULAR" && previousGross !== null && compare(previousGross, v.grossPrice!) === 0 && resolved.regular!.priceListId === list!.id && !validTo) {
    throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { grossPrice: [`Der Preis entspricht dem ab diesem Zeitpunkt gültigen Preis (${fmtMoney(previousGross)}).`] });
  }
  const evaluation = evaluatePrice({
    grossPrice: v.grossPrice!,
    taxRatePercent: taxRate,
    landedCost: basis?.cost?.landedCost ?? null,
    // Aktionen sind gewollte Preissenkungen: Margen werden geprüft, die Änderungsschwelle nicht
    previousGrossPrice: v.type === "PROMOTION" ? null : previousGross,
    targetMarginPercent: params.targetMarginPercent,
    minMarginPercent: params.minMarginPercent,
    minPriceGross: params.minPriceGross,
    approvalThresholdPercent: settings.approvalThresholdPercent,
    approvalAlways: settings.approvalAlways,
  });
  const prepared: Prepared = { list: list!, central, validFrom, validTo, taxRate, evaluation, previousGross, landedCost: basis?.cost?.landedCost ?? null };
  return { v, product, prepared };
}

export async function previewPrice(ctx: PricingContext, productId: string, input: unknown, clock: Clock = {}): Promise<Evaluation> {
  requirePermission(ctx, "price.read");
  const { prepared } = await preparePrice(ctx, productId, input, clock.now ?? new Date());
  return prepared.evaluation;
}

export async function proposePrice(ctx: PricingContext, productId: string, input: unknown, clock: Clock = {}): Promise<ProposalResult> {
  requirePermission(ctx, "price.manage");
  const now = clock.now ?? new Date();
  const { v, product, prepared } = await preparePrice(ctx, productId, input, now);
  const { evaluation } = prepared;
  const needsApproval = evaluation.requiresApproval;
  const effectiveFrom = needsApproval ? null : maxDate(prepared.validFrom, now);

  return db.$transaction(async (tx) => {
    const price = await tx.price.create({
      data: {
        organizationId: ctx.organizationId,
        priceListId: prepared.list.id,
        productId,
        type: v.type,
        status: needsApproval ? "PENDING_APPROVAL" : "APPROVED",
        grossPrice: v.grossPrice!,
        netPrice: evaluation.netPrice,
        taxRatePercent: prepared.taxRate,
        validFrom: prepared.validFrom,
        validTo: prepared.validTo,
        effectiveFrom,
        reason: v.reason,
        landedCost: prepared.landedCost,
        marginPercent: evaluation.marginPercent,
        markupPercent: evaluation.markupPercent,
        previousGrossPrice: prepared.previousGross,
        warnings: evaluation.issues as unknown as Prisma.InputJsonValue,
        createdById: ctx.userId,
        createdByName: ctx.userName,
      },
    });
    let labelsQueued = 0;
    if (needsApproval) {
      await tx.approvalRequest.create({
        data: {
          organizationId: ctx.organizationId,
          entityType: "Price",
          entityId: price.id,
          reasons: evaluation.issues.filter((i) => i.requiresApproval).map((i) => ({ code: i.code, message: i.message })) as unknown as Prisma.InputJsonValue,
          summary: `${PRICE_TYPE_LABELS[v.type]} ${product.articleNumber} ${product.name}: ${prepared.previousGross ? `${fmtMoney(prepared.previousGross)} → ` : ""}${fmtMoney(v.grossPrice!)} (${prepared.list.name})`,
          requestedById: ctx.userId,
          requestedByName: ctx.userName,
          requestedAt: now,
        },
      });
    } else {
      labelsQueued = await enqueuePriceLabels(tx, price, ctx);
      if (effectiveFrom! <= now) await activatePriceTx(tx, price, now);
    }
    await tx.auditLog.create({
      data: {
        organizationId: ctx.organizationId,
        entityType: "Price",
        entityId: price.id,
        action: needsApproval ? "PRICE_REQUESTED" : "PRICE_CREATED",
        changes: { productId, priceList: prepared.list.code, type: v.type, grossPrice: v.grossPrice, previousGrossPrice: prepared.previousGross, validFrom: prepared.validFrom.toISOString(), validTo: prepared.validTo?.toISOString() ?? null, issues: evaluation.issues.map((i) => i.code) },
        userId: ctx.userId,
        userName: ctx.userName,
      },
    });
    return { priceId: price.id, status: price.status as ProposalResult["status"], evaluation, labelsQueued, effectiveFrom: effectiveFrom?.toISOString() ?? null };
  });
}

// ─────────────────────────────────────────────────────────────
// Freigabe (Vier-Augen-Prinzip)
// ─────────────────────────────────────────────────────────────

export type ApprovalListItem = {
  id: string;
  status: string;
  summary: string;
  reasons: { code: string; message: string }[];
  requestedByName: string;
  requestedById: string;
  requestedAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  comment: string | null;
  price: PriceHistoryEntry | null;
  product: { id: string; articleNumber: string; name: string } | null;
  canDecide: boolean;
};

export async function listApprovals(ctx: PricingContext, query: { status?: string } = {}, clock: Clock = {}): Promise<ApprovalListItem[]> {
  requirePermission(ctx, "price.read");
  const now = clock.now ?? new Date();
  const status = query.status === "ALL" ? undefined : query.status && ["PENDING", "APPROVED", "REJECTED", "CANCELLED"].includes(query.status) ? (query.status as "PENDING") : "PENDING";
  const rows = await db.approvalRequest.findMany({
    where: { organizationId: ctx.organizationId, ...(status ? { status } : {}) },
    orderBy: { requestedAt: status === "PENDING" ? "asc" : "desc" },
    take: 200,
  });
  const prices = await db.price.findMany({ where: { id: { in: rows.map((r) => r.entityId) } }, include: { product: { select: { id: true, articleNumber: true, name: true } } } });
  const priceMap = new Map(prices.map((p) => [p.id, p]));
  const { lists } = await loadPriceLists(ctx.organizationId);
  const approvals = new Map(rows.map((r) => [r.entityId, r]));
  const canApprove = ctx.permissions.has("price.approve");
  return rows.map((r) => {
    const p = priceMap.get(r.entityId);
    return {
      id: r.id,
      status: r.status,
      summary: r.summary,
      reasons: r.reasons as { code: string; message: string }[],
      requestedByName: r.requestedByName,
      requestedById: r.requestedById,
      requestedAt: r.requestedAt.toISOString(),
      decidedByName: r.decidedByName,
      decidedAt: r.decidedAt?.toISOString() ?? null,
      comment: r.comment,
      price: p ? toEntry(p, lists, approvals, now) : null,
      product: p?.product ?? null,
      canDecide: canApprove && r.status === "PENDING" && r.requestedById !== ctx.userId,
    };
  });
}

export async function decideApproval(ctx: PricingContext, approvalId: string, input: unknown, clock: Clock = {}): Promise<{ status: string; labelsQueued: number }> {
  requirePermission(ctx, "price.approve");
  const now = clock.now ?? new Date();
  const { decision, comment } = parse(approvalDecisionSchema, input);
  if (!/^[0-9a-f-]{36}$/i.test(approvalId)) throw new NotFoundError("Freigabeantrag nicht gefunden.");
  const request = await db.approvalRequest.findFirst({ where: { id: approvalId, organizationId: ctx.organizationId } });
  if (!request) throw new NotFoundError("Freigabeantrag nicht gefunden.");
  if (request.requestedById === ctx.userId) {
    throw new ForbiddenError("Vier-Augen-Prinzip: Eigene Anträge können nicht selbst freigegeben oder abgelehnt werden.");
  }
  if (request.status !== "PENDING") throw new ConflictError("Über diesen Antrag wurde bereits entschieden.", { status: request.status });
  const price = await db.price.findFirstOrThrow({ where: { id: request.entityId, organizationId: ctx.organizationId } });
  if (decision === "APPROVE" && price.validTo && price.validTo <= now) {
    throw new ValidationError("Der Preiszeitraum ist bereits abgelaufen. Bitte ablehnen und neu beantragen.", { _form: ["Zeitraum abgelaufen."] });
  }

  return db.$transaction(async (tx: Tx) => {
    const claimed = await tx.approvalRequest.updateMany({
      where: { id: approvalId, status: "PENDING" },
      data: { status: decision === "APPROVE" ? "APPROVED" : "REJECTED", decidedById: ctx.userId, decidedByName: ctx.userName, decidedAt: now, comment },
    });
    if (claimed.count === 0) throw new ConflictError("Über diesen Antrag wurde bereits entschieden.");
    let labelsQueued = 0;
    if (decision === "APPROVE") {
      const updated = await tx.price.update({ where: { id: price.id }, data: { status: "APPROVED", effectiveFrom: maxDate(price.validFrom, now) } });
      labelsQueued = await enqueuePriceLabels(tx, updated, ctx);
      if (updated.effectiveFrom! <= now) await activatePriceTx(tx, updated, now);
    } else {
      await tx.price.update({ where: { id: price.id }, data: { status: "REJECTED" } });
    }
    await tx.auditLog.create({
      data: {
        organizationId: ctx.organizationId,
        entityType: "Price",
        entityId: price.id,
        action: decision === "APPROVE" ? "PRICE_APPROVED" : "PRICE_REJECTED",
        changes: { approvalId, comment },
        userId: ctx.userId,
        userName: ctx.userName,
      },
    });
    return { status: decision === "APPROVE" ? "APPROVED" : "REJECTED", labelsQueued };
  });
}

/** Zieht einen beantragten oder noch nicht wirksamen Preis zurück. */
export async function cancelPrice(ctx: PricingContext, priceId: string, clock: Clock = {}): Promise<void> {
  requirePermission(ctx, "price.manage");
  const now = clock.now ?? new Date();
  if (!/^[0-9a-f-]{36}$/i.test(priceId)) throw new NotFoundError("Preis nicht gefunden.");
  const price = await db.price.findFirst({ where: { id: priceId, organizationId: ctx.organizationId } });
  if (!price) throw new NotFoundError("Preis nicht gefunden.");
  const cancellable = price.status === "PENDING_APPROVAL" || (price.status === "APPROVED" && price.activatedAt === null && price.effectiveFrom! > now);
  if (!cancellable) {
    throw new ConflictError("Dieser Preis ist bereits wirksam oder abgeschlossen und kann nicht mehr zurückgezogen werden. Bitte einen neuen Preis anlegen.");
  }
  await db.$transaction(async (tx) => {
    const updated = await tx.price.updateMany({
      where: { id: priceId, status: price.status, activatedAt: null },
      data: { status: "CANCELLED", cancelledAt: now, cancelledById: ctx.userId },
    });
    if (updated.count === 0) throw new ConflictError("Der Preis wurde zwischenzeitlich verändert. Bitte neu laden.");
    await tx.approvalRequest.updateMany({ where: { entityType: "Price", entityId: priceId, status: "PENDING" }, data: { status: "CANCELLED" } });
    await removePriceLabels(tx, priceId, ctx, now);
    await tx.auditLog.create({
      data: { organizationId: ctx.organizationId, entityType: "Price", entityId: priceId, action: "PRICE_CANCELLED", changes: {}, userId: ctx.userId, userName: ctx.userName },
    });
  });
}
