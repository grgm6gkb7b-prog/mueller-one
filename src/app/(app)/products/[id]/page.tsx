import { Pencil } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { HistoryList } from "@/components/products/history-list";
import { ProductLinksPanel } from "@/components/products/links";
import { QualityBadge, StatusBadge } from "@/components/products/badges";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, PageHeader } from "@/components/ui/feedback";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PRODUCT_FIELD_LABELS } from "@/modules/products/labels";
import { ASSORTMENT_LABELS } from "@/modules/products/schema";
import { getProductLinks, suggestionsFor } from "@/modules/products/relations";
import { getProduct, getProductHistory } from "@/modules/products/service";
import { placementsForProduct } from "@/modules/space/service";
import { hasPermission } from "@/server/authz/guard";
import { NotFoundError } from "@/server/errors";
import { pageContext } from "@/server/page-context";
import { cn, formatDateTime, formatDecimal } from "@/lib/utils";
import { loadPriceLists, resolvePrices } from "@/modules/pricing/data";

export const metadata: Metadata = { title: "Artikel" };

function Row({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="grid grid-cols-[minmax(140px,40%)_1fr] gap-3 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("min-w-0 break-words", mono && "font-mono text-xs")}>{value === null || value === undefined || value === "" ? <span className="text-muted-foreground">–</span> : value}</dd>
    </div>
  );
}

export default async function ProductDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> }) {
  const { id } = await params;
  const { saved } = await searchParams;
  const ctx = await pageContext();
  const product = await getProduct(ctx, id).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const canHistory = hasPermission(ctx, "product.history");
  const history = canHistory ? await getProductHistory(ctx, id) : [];
  const placements = await placementsForProduct(ctx, id);
  const links = await getProductLinks(ctx, id);
  const suggestions = ["PHASE_OUT", "BLOCKED", "DELISTED"].includes(product.fields.status) ? await suggestionsFor(ctx.organizationId, id) : [];
  const linkCount = links.variants.length + links.siblings.length + (links.parent ? 1 : 0) + (links.replacement ? 1 : 0) + links.replaces.length + links.alternatives.length + links.accessories.length + links.accessoryOf.length;
  const { central } = await loadPriceLists(ctx.organizationId);
  const resolved = (await resolvePrices(ctx.organizationId, [id], new Date(), { centralId: central.id })).get(id);
  const euro = (v: string) => Number(v).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
  const d = product.display;
  const f = product.fields;
  const L = PRODUCT_FIELD_LABELS;
  const suppliers = (d.suppliers as { supplier: string; supplierArticleNumber: string | null; isPreferred: boolean; listPurchasePrice: string | null; leadTimeDays: number | null }[]) ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<span className="font-mono">Artikel {f.articleNumber}</span>}
        title={f.name}
        description={f.shortDescription ?? undefined}
        actions={
          hasPermission(ctx, "product.update") ? (
            <Button asChild>
              <Link href={`/products/${id}/edit`}>
                <Pencil /> Bearbeiten
              </Link>
            </Button>
          ) : undefined
        }
      />
      {saved === "1" && <Alert variant="success">Der Artikel wurde gespeichert.</Alert>}
      {suggestions.length > 0 && (
        <Alert variant="warning" title="Statt dieses Artikels anbieten">
          {suggestions.map((p, i) => (
            <span key={p.id}>
              {i > 0 && ", "}
              <Link className="font-medium underline" href={`/products/${p.id}`}>{p.articleNumber} {p.name}</Link>
            </span>
          ))}
        </Alert>
      )}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <StatusBadge status={f.status} />
        <QualityBadge score={product.qualityScore} />
        <span className="text-muted-foreground">
          Angelegt {formatDateTime(product.createdAt)} · Geändert {formatDateTime(product.updatedAt)} · Version {product.version}
        </span>
      </div>

      <Tabs defaultValue="data">
        <TabsList>
          <TabsTrigger value="data">Stammdaten</TabsTrigger>
          <TabsTrigger value="suppliers">Lieferanten ({suppliers.length})</TabsTrigger>
          <TabsTrigger value="links">Varianten und Bezüge ({linkCount})</TabsTrigger>
          <TabsTrigger value="quality">Datenqualität ({product.qualityIssues.length})</TabsTrigger>
          {canHistory && <TabsTrigger value="history">Änderungshistorie ({history.length})</TabsTrigger>}
        </TabsList>

        <TabsContent value="data" className="grid gap-5 lg:grid-cols-2">
          <Card className="lg:col-span-2">
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Verkaufspreis</CardTitle>
              {hasPermission(ctx, "price.read") && (
                <Link href={`/pricing/${id}`} className="text-sm text-accent hover:underline">Preis kalkulieren und ändern</Link>
              )}
            </CardHeader>
            <CardContent>
              <dl className="divide-y">
                <Row label="Gültiger Preis (brutto)" value={resolved?.effective ? <span className="text-base font-semibold tabular-nums">{euro(resolved.effective.grossPrice)}{resolved.promotion ? " (Aktion)" : ""}</span> : "Noch kein Verkaufspreis hinterlegt"} />
                {resolved?.promotion && resolved.regular && <Row label="Normalpreis" value={euro(resolved.regular.grossPrice)} />}
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Identifikation</CardTitle></CardHeader>
            <CardContent>
              <dl className="divide-y">
                <Row label="Interne ID" value={product.id} mono />
                <Row label={L.articleNumber} value={f.articleNumber} mono />
                <Row label={L.gtin} value={f.gtin} mono />
                <Row label={L.additionalBarcodes} value={f.additionalBarcodes.join(", ")} mono />
                <Row label={L.brand} value={f.brand} />
                <Row label={L.manufacturer} value={f.manufacturer} />
                <Row label={L.manufacturerArticleNumber} value={f.manufacturerArticleNumber} mono />
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Klassifizierung</CardTitle></CardHeader>
            <CardContent>
              <dl className="divide-y">
                <Row label={L.category} value={d.category as string} />
                <Row label={L.taxCode} value={d.taxCode as string} />
                <Row label={L.assortmentType} value={ASSORTMENT_LABELS[f.assortmentType]} />
                <Row label={L.season} value={f.season} />
                <Row label="ABC / XYZ" value={[f.abcClass, f.xyzClass].filter(Boolean).join(" / ")} />
                <Row label={L.serialNumberRequired} value={f.serialNumberRequired ? "Ja" : "Nein"} />
                <Row label={L.depositRequired} value={f.depositRequired ? `Ja${f.depositAmount ? `, ${formatDecimal(f.depositAmount, 2)} €` : ""}` : "Nein"} />
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Einheiten</CardTitle></CardHeader>
            <CardContent>
              <dl className="divide-y">
                <Row label={L.baseUnit} value={d.baseUnit as string} />
                <Row label={L.salesUnit} value={(d.salesUnit as string) ?? "wie Basiseinheit"} />
                <Row label={L.purchaseUnit} value={(d.purchaseUnit as string) ?? "wie Basiseinheit"} />
                <Row label={L.purchaseUnitFactor} value={formatDecimal(f.purchaseUnitFactor, 6)} />
                <Row label={L.packagingQuantity} value={formatDecimal(f.packagingQuantity)} />
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Disposition und Lager</CardTitle></CardHeader>
            <CardContent>
              <dl className="divide-y">
                <Row label={L.minStock} value={formatDecimal(f.minStock)} />
                <Row label={L.safetyStock} value={formatDecimal(f.safetyStock)} />
                <Row label={L.targetStock} value={formatDecimal(f.targetStock)} />
                <Row label={L.replenishmentDays} value={f.replenishmentDays} />
                <Row label={L.defaultLocation} value={f.defaultLocation} mono />
              </dl>
              {hasPermission(ctx, "space.read") && (
                <div className="mt-3 text-sm">
                  <p className="text-muted-foreground">Regalplätze</p>
                  {placements.length === 0 ? (
                    <p>Auf keinem Regal platziert.</p>
                  ) : (
                    <ul>
                      {placements.map((pl) => (
                        <li key={`${pl.fixtureId}-${pl.shelfNo}`}>
                          <Link className="font-mono text-xs hover:underline" href={`/space/fixtures/${pl.fixtureId}`}>{pl.fixtureCode}</Link> {pl.fixtureName}, Boden {pl.shelfNo}: {pl.facings} Facings, Kapazität {pl.capacity}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
          {f.longDescription && (
            <Card className="lg:col-span-2">
              <CardHeader><CardTitle>Langbeschreibung</CardTitle></CardHeader>
              <CardContent className="whitespace-pre-line text-sm">{f.longDescription}</CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="suppliers">
          <Card>
            <CardContent className="p-0">
              {suppliers.length === 0 ? (
                <p className="px-5 py-6 text-sm text-muted-foreground">Kein Lieferant zugeordnet.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-muted/60 text-left text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2">Lieferant</th>
                      <th className="px-4 py-2">Lief.-Artikelnr.</th>
                      <th className="px-4 py-2 text-right">Listen-EK</th>
                      <th className="px-4 py-2 text-right">Lieferzeit</th>
                      <th className="px-4 py-2">Rolle</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {suppliers.map((s) => (
                      <tr key={s.supplier}>
                        <td className="px-4 py-2">{s.supplier}</td>
                        <td className="px-4 py-2 font-mono text-xs">{s.supplierArticleNumber ?? "–"}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{s.listPurchasePrice ? `${formatDecimal(s.listPurchasePrice, 4)} €` : "–"}</td>
                        <td className="px-4 py-2 text-right">{s.leadTimeDays !== null ? `${s.leadTimeDays} Tage` : "–"}</td>
                        <td className="px-4 py-2">{s.isPreferred ? "Hauptlieferant" : "Alternativ"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="links">
          <ProductLinksPanel productId={id} links={links} canEdit={hasPermission(ctx, "product.update")} />
        </TabsContent>

        <TabsContent value="quality">
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Datenqualität</CardTitle>
              <QualityBadge score={product.qualityScore} />
            </CardHeader>
            <CardContent>
              {product.qualityIssues.length === 0 ? (
                <p className="text-sm text-success">Keine Auffälligkeiten gefunden.</p>
              ) : (
                <ul className="divide-y text-sm">
                  {product.qualityIssues.map((i) => (
                    <li key={i.code} className="flex items-start justify-between gap-4 py-2">
                      <span>
                        <span className={cn("mr-2 inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase", i.severity === "error" ? "bg-danger-soft text-danger" : i.severity === "warning" ? "bg-warning-soft text-warning" : "bg-muted text-muted-foreground")}>
                          {i.severity === "error" ? "Fehler" : i.severity === "warning" ? "Warnung" : "Hinweis"}
                        </span>
                        {i.message}
                      </span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">−{i.weight}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {canHistory && (
          <TabsContent value="history">
            <HistoryList entries={history} />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
