import { Package, Tags } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { CalcParamsForm } from "@/components/pricing/calc-params-form";
import { MarginValue } from "@/components/pricing/price-badges";
import { PriceChangeForm } from "@/components/pricing/price-change-form";
import { PriceHistory } from "@/components/pricing/price-history";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, PageHeader } from "@/components/ui/feedback";
import { formatDateTime } from "@/lib/utils";
import { fmtMoney, fmtPercent } from "@/modules/pricing/evaluate";
import { getProductPricing } from "@/modules/pricing/service";
import { hasPermission } from "@/server/authz/guard";
import { NotFoundError } from "@/server/errors";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Preis und Kalkulation" };

function Row({ label, value, strong }: { label: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 py-1.5 text-sm ${strong ? "font-semibold" : ""}`}>
      <dt className={strong ? "" : "text-muted-foreground"}>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

export default async function ProductPricingPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "price.read")) return <Forbidden />;
  const { id } = await params;
  const d = await getProductPricing(ctx, id).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const canManage = hasPermission(ctx, "price.manage");
  const cost = d.basis?.cost ?? null;
  const ev = d.currentEvaluation;
  const centralState = d.lists.find((l) => l.list.scope === "CENTRAL");

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<span className="font-mono">Artikel {d.product.articleNumber}</span>}
        title={d.product.name}
        description={`Verkaufseinheit: ${d.product.unitLabel} · Steuer: ${d.product.taxLabel ?? "nicht gepflegt"}`}
        actions={
          <>
            {hasPermission(ctx, "product.read") && (
              <Button variant="outline" asChild>
                <Link href={`/products/${id}`}><Package /> Artikelstamm</Link>
              </Button>
            )}
            {hasPermission(ctx, "label.print") && (
              <Button variant="outline" asChild>
                <Link href={`/labels?product=${id}`}><Tags /> Etikett drucken</Link>
              </Button>
            )}
          </>
        }
      />
      {ev?.issues.some((i) => i.code === "NEGATIVE_MARGIN") && <Alert variant="danger" title="Negative Marge">Der aktuelle Verkaufspreis liegt unter dem Einstandspreis.</Alert>}
      {!cost && <Alert variant="warning" title="Kein Einkaufspreis">Für diesen Artikel ist kein Einkaufspreis hinterlegt. Marge und Preisuntergrenze können nicht geprüft werden; Preisänderungen benötigen eine Freigabe.</Alert>}

      <div className="grid gap-5 lg:grid-cols-3">
        {d.lists.map((s) => (
          <Card key={s.list.id}>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>{s.list.name}</CardTitle>
              {s.list.scope === "STORE" && <Badge variant={s.isLocal ? "accent" : "outline"}>{s.isLocal ? "lokaler Preis" : "wie zentral"}</Badge>}
            </CardHeader>
            <CardContent>
              {s.effective ? (
                <>
                  <p className="text-3xl font-semibold tabular-nums">
                    {fmtMoney(s.effective.grossPrice)}
                    {s.promotion && <Badge variant="accent" className="ml-2 align-middle">Aktion</Badge>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    gültig seit {formatDateTime(s.effective.effectiveFrom)}
                    {s.effective.validTo ? ` bis ${formatDateTime(s.effective.validTo)}` : ""}
                    {s.promotion && s.regular ? ` · regulär ${fmtMoney(s.regular.grossPrice)}` : ""}
                  </p>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">Kein gültiger Preis.</p>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_1.2fr]">
        <Card>
          <CardHeader>
            <CardTitle>Kalkulation</CardTitle>
            <CardDescription>
              Basis: {d.basis ? `${d.basis.supplierLabel}${d.basis.isPreferred ? " (Hauptlieferant)" : ""}` : "kein Lieferant mit Einkaufspreis"} · Beträge netto je {d.product.unitLabel}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="divide-y">
              <Row label="Listen-EK" value={fmtMoney(cost?.listPrice)} />
              <Row label="− Sofortrabatt" value={fmtMoney(cost?.discountAmount)} />
              <Row label="= Netto-EK" value={fmtMoney(cost?.netPurchasePrice)} />
              <Row label="+ Bezugskosten" value={fmtMoney(cost?.freightCost)} />
              <Row label="= Einstandspreis" value={fmtMoney(cost?.landedCost)} strong />
              <Row label="− Nachgelagerte Konditionen" value={fmtMoney(cost?.backendDiscountAmount)} />
              <Row label="= Netto-Netto-Einstand" value={fmtMoney(cost?.netNetCost)} />
            </dl>
            {centralState?.effective && ev && (
              <dl className="divide-y rounded-md border px-3">
                <Row label="Brutto-VK (zentral)" value={fmtMoney(centralState.effective.grossPrice)} strong />
                <Row label={`− Umsatzsteuer ${d.product.taxRatePercent?.replace(".", ",")} %`} value={fmtMoney((Number(centralState.effective.grossPrice) - Number(ev.netPrice)).toFixed(4))} />
                <Row label="= Netto-VK" value={fmtMoney(ev.netPrice)} />
                <Row label="Rohertrag" value={fmtMoney(ev.grossProfit)} />
                <Row label="Handelsspanne (vom VK)" value={<MarginValue value={ev.marginPercent} target={d.params.targetMarginPercent} />} />
                <Row label="Kalkulationsaufschlag (auf Einstand)" value={fmtPercent(ev.markupPercent)} />
                <Row label="Preisuntergrenze brutto" value={fmtMoney(ev.floorGross)} />
              </dl>
            )}
            <p className="text-xs text-muted-foreground">
              Zielspanne {d.params.targetMarginPercent.replace(".", ",")} %{d.params.targetIsDefault ? " (Standard)" : ""} · Mindestspanne {d.params.minMarginPercent.replace(".", ",")} %
              {d.params.minIsDefault ? " (Standard)" : ""}
              {d.suggestedGross ? ` · Preisvorschlag nach Zielspanne: ${fmtMoney(d.suggestedGross)}` : ""}
            </p>
            {canManage && (
              <details className="rounded-md border p-3">
                <summary className="cursor-pointer text-sm font-medium">Kalkulation und Konditionen bearbeiten</summary>
                <div className="pt-3">
                  <CalcParamsForm
                    productId={id}
                    version={d.product.pricingVersion}
                    params={{ targetMarginPercent: d.params.targetIsDefault ? null : d.params.targetMarginPercent, minMarginPercent: d.params.minIsDefault ? null : d.params.minMarginPercent, minPriceGross: d.params.minPriceGross, contentQuantity: d.params.contentQuantity, contentUnit: d.params.contentUnit }}
                    defaults={{ targetMarginPercent: d.settings.defaultTargetMarginPercent, minMarginPercent: d.settings.defaultMinMarginPercent }}
                    conditions={d.costs.map((c) => ({ supplierId: c.supplierId, supplierLabel: c.supplierLabel, discountPercent: c.discountPercent, freightCostAmount: c.freightCostAmount, freightCostPercent: c.freightCostPercent, backendDiscountPercent: c.backendDiscountPercent }))}
                  />
                </div>
              </details>
            )}
          </CardContent>
        </Card>

        {canManage ? (
          <PriceChangeForm
            productId={id}
            lists={d.lists.map((s) => ({ id: s.list.id, name: s.list.name, scope: s.list.scope, regularGross: s.regular?.grossPrice ?? null }))}
            taxRatePercent={d.product.taxRatePercent}
            landedCost={cost?.landedCost ?? null}
            targetMarginPercent={d.params.targetMarginPercent}
            minMarginPercent={d.params.minMarginPercent}
            minPriceGross={d.params.minPriceGross}
            approvalThresholdPercent={d.settings.approvalThresholdPercent}
            approvalAlways={d.settings.approvalAlways}
            roundingRule={d.settings.roundingRule}
            suggestedGross={d.suggestedGross}
          />
        ) : (
          <Card>
            <CardHeader><CardTitle>Preis ändern</CardTitle></CardHeader>
            <CardContent className="text-sm text-muted-foreground">Für Preisänderungen fehlt Ihnen die Berechtigung „Preisänderungen beantragen“.</CardContent>
          </Card>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Preishistorie</CardTitle>
          <CardDescription>Alle Preise bleiben unverändert gespeichert. Korrekturen erfolgen durch einen neuen Preis.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <PriceHistory entries={d.history} canManage={canManage} />
        </CardContent>
      </Card>
    </div>
  );
}
