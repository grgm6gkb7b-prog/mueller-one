import { Prisma } from "@/generated/prisma/client";
import { berlinDate, buildLabelData, loadPriceLists, loadPricingProduct, listContext, loadSettings, pricingProductInclude, resolvePrices, type PriceRow, type Tx } from "@/modules/pricing/data";

/**
 * Automatische Druckaufträge bei Preisänderungen (Druckwarteschlange). Wird innerhalb der
 * Transaktion aufgerufen, die einen Preis freigibt. Je Preisliste und Stichtag gibt es höchstens
 * einen offenen automatischen Auftrag; neue Preisänderungen werden dort gesammelt (Sammeldruck).
 */

type Actor = { userId: string; userName: string };

export async function resolveTemplateVersion(tx: Tx, organizationId: string, preferredTemplateId: string | null) {
  const template =
    (preferredTemplateId ? await tx.labelTemplate.findFirst({ where: { id: preferredTemplateId, organizationId, isActive: true } }) : null) ??
    (await tx.labelTemplate.findFirst({ where: { organizationId, isActive: true }, orderBy: { createdAt: "asc" } }));
  if (!template) return null;
  return tx.labelTemplateVersion.findUnique({ where: { templateId_version: { templateId: template.id, version: template.currentVersion } } });
}

async function openAutoJob(tx: Tx, organizationId: string, priceListId: string, listName: string, dueDate: Date, templateVersionId: string, actor: Actor) {
  const title = `Preisänderungen ab ${new Intl.DateTimeFormat("de-DE", { timeZone: "UTC" }).format(dueDate)} – ${listName}`;
  // Gleichzeitige Freigaben: der partielle Unique-Index verhindert doppelte offene Aufträge
  await tx.$executeRaw`
    INSERT INTO label_print_jobs (id, organization_id, title, source, status, template_version_id, price_list_id, due_date, created_by_id, created_by_name)
    VALUES (gen_random_uuid(), ${organizationId}::uuid, ${title}, 'PRICE_CHANGE', 'OPEN', ${templateVersionId}::uuid, ${priceListId}::uuid, ${dueDate}::date, ${actor.userId}, ${actor.userName})
    ON CONFLICT (organization_id, price_list_id, due_date) WHERE source = 'PRICE_CHANGE' AND status = 'OPEN' DO NOTHING`;
  return tx.labelPrintJob.findFirstOrThrow({ where: { organizationId, priceListId, dueDate, source: "PRICE_CHANGE", status: "OPEN" } });
}

/**
 * Legt Etiketten für einen freigegebenen Preis an: zum Gültigkeitsbeginn mit dem neuen Preis und –
 * bei befristeten Preisen – zum Ende mit dem dann wieder gültigen Preis.
 * Gibt die Anzahl neu aufgenommener Etiketten zurück (0, wenn automatische Aufträge abgeschaltet sind).
 */
export async function enqueuePriceLabels(tx: Tx, price: PriceRow, actor: Actor): Promise<number> {
  const settings = await loadSettings(price.organizationId, tx);
  if (!settings.autoLabelJobs || !price.effectiveFrom) return 0;
  const version = await resolveTemplateVersion(tx, price.organizationId, settings.defaultLabelTemplateId);
  if (!version) return 0;
  const { central, lists } = await loadPriceLists(price.organizationId, tx);
  const list = lists.find((l) => l.id === price.priceListId);
  if (!list) return 0;
  const product = await loadPricingProduct(price.organizationId, price.productId, tx);
  let added = 0;

  const startJob = await openAutoJob(tx, price.organizationId, list.id, list.name, berlinDate(price.effectiveFrom), version.id, actor);
  const startData = buildLabelData(product, price, list.scope === "STORE" ? list.name : null);
  added += (
    await tx.labelPrintJobItem.createMany({
      data: [{ jobId: startJob.id, productId: product.id, priceId: price.id, purpose: "START", data: startData as unknown as Prisma.InputJsonValue }],
      skipDuplicates: true,
    })
  ).count;

  if (price.validTo) {
    // Preis, der nach dem Ende gilt (ohne den befristeten Preis selbst)
    const resolved = await resolvePrices(price.organizationId, [product.id], price.validTo, { ...listContext(list, central), excludePriceId: price.id }, tx);
    const after = resolved.get(product.id)?.effective;
    if (after) {
      const endJob = await openAutoJob(tx, price.organizationId, list.id, list.name, berlinDate(price.validTo), version.id, actor);
      const endData = buildLabelData(product, { ...after.row, effectiveFrom: price.validTo }, list.scope === "STORE" ? list.name : null);
      added += (
        await tx.labelPrintJobItem.createMany({
          data: [{ jobId: endJob.id, productId: product.id, priceId: price.id, purpose: "END", data: endData as unknown as Prisma.InputJsonValue }],
          skipDuplicates: true,
        })
      ).count;
    }
  }
  return added;
}

/** Entfernt Etiketten eines zurückgezogenen Preises aus noch offenen Aufträgen; leere Aufträge werden storniert. */
export async function removePriceLabels(tx: Tx, priceId: string, actor: Actor, now: Date): Promise<void> {
  const items = await tx.labelPrintJobItem.findMany({ where: { priceId, job: { status: "OPEN" } }, select: { id: true, jobId: true } });
  if (!items.length) return;
  await tx.labelPrintJobItem.deleteMany({ where: { id: { in: items.map((i) => i.id) } } });
  for (const jobId of new Set(items.map((i) => i.jobId))) {
    const remaining = await tx.labelPrintJobItem.count({ where: { jobId } });
    if (remaining === 0) {
      await tx.labelPrintJob.update({ where: { id: jobId }, data: { status: "CANCELLED", cancelledAt: now, cancelledByName: actor.userName } });
    }
  }
}

/**
 * Druckauftrag für einen Wareneingang (Phase 3): ein Regaletikett je Artikel mit dem aktuell gültigen
 * Preis der Preisliste des Marktes (sonst zentral). Artikel ohne gültigen Preis werden zurückgemeldet.
 */
export async function enqueueReceiptLabels(
  tx: Tx,
  args: { organizationId: string; receiptId: string; receiptNumber: string; storeId: string; productIds: string[]; actor: Actor; now: Date },
): Promise<{ jobId: string | null; added: number; withoutPrice: string[] }> {
  if (!args.productIds.length) return { jobId: null, added: 0, withoutPrice: [] };
  const settings = await loadSettings(args.organizationId, tx);
  const version = await resolveTemplateVersion(tx, args.organizationId, settings.defaultLabelTemplateId);
  if (!version) return { jobId: null, added: 0, withoutPrice: [] };
  const { central, lists } = await loadPriceLists(args.organizationId, tx);
  const list = lists.find((l) => l.storeId === args.storeId) ?? central;
  const products = await tx.product.findMany({ where: { id: { in: args.productIds }, organizationId: args.organizationId }, include: pricingProductInclude, orderBy: { articleNumber: "asc" } });
  const resolved = await resolvePrices(args.organizationId, products.map((p) => p.id), args.now, listContext(list, central), tx);
  const items: Prisma.LabelPrintJobItemCreateManyInput[] = [];
  const withoutPrice: string[] = [];
  for (const p of products) {
    const eff = resolved.get(p.id)?.effective;
    if (!eff) {
      withoutPrice.push(p.id);
      continue;
    }
    items.push({ jobId: "", productId: p.id, priceId: eff.id, purpose: "CURRENT", quantity: 1, data: buildLabelData(p, eff.row, list.scope === "STORE" ? list.name : null) as unknown as Prisma.InputJsonValue });
  }
  if (!items.length) return { jobId: null, added: 0, withoutPrice };
  const job = await tx.labelPrintJob.create({
    data: {
      organizationId: args.organizationId,
      title: `Wareneingang ${args.receiptNumber}`,
      source: "GOODS_RECEIPT",
      templateVersionId: version.id,
      priceListId: list.id,
      goodsReceiptId: args.receiptId,
      dueDate: berlinDate(args.now),
      createdById: args.actor.userId,
      createdByName: args.actor.userName,
      createdAt: args.now,
    },
  });
  await tx.labelPrintJobItem.createMany({ data: items.map((i) => ({ ...i, jobId: job.id })) });
  return { jobId: job.id, added: items.length, withoutPrice };
}
