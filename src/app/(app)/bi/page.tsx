import type { Metadata } from "next";
import Link from "next/link";
import { BiFilterBar } from "@/components/bi/filter-bar";
import { formatKpi } from "@/components/bi/format";
import { DeltaBadge, periodLabel } from "@/components/bi/kpi-parts";
import { Forbidden } from "@/components/forbidden";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { KPI_GROUPS, KPIS } from "@/modules/bi/catalog";
import { biOverview } from "@/modules/bi/service";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Business Intelligence" };

export default async function BiPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "report.read")) return <Forbidden />;
  const sp = await searchParams;
  const o = await biOverview(ctx, sp);
  const q = new URLSearchParams({ from: o.filter.from, to: o.filter.to, ...(o.filter.storeId ? { storeId: o.filter.storeId } : {}), ...(o.filter.categoryId ? { categoryId: o.filter.categoryId } : {}) }).toString();
  const prevLabel = `Vorperiode (${periodLabel(o.previous)})`;
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Business Intelligence" title="Kennzahlen" description={`Zeitraum ${periodLabel(o.filter)}. Jede Kennzahl wird aus den gebuchten Daten berechnet; ein Klick zeigt Formel, Herkunft und alle Belege.`} />
      <BiFilterBar filter={o.filter} stores={o.stores} categories={o.categories} />
      {KPI_GROUPS.map((g) => (
        <section key={g} aria-labelledby={`grp-${g}`} className="space-y-3">
          <h2 id={`grp-${g}`} className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{g}</h2>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {o.kpis.filter((k) => k.group === g).map((k) => (
              <Link key={k.key} href={`/bi/${k.key}?${q}`} className="group">
                <Card className="h-full transition-colors group-hover:border-accent/50">
                  <CardContent className="space-y-1.5">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{k.label}</p>
                    <p className="text-2xl font-semibold tabular-nums" data-testid={`kpi-${k.key}`}>{formatKpi(k.value, k.unit)}</p>
                    {k.period ? <DeltaBadge value={k.value} previous={k.previous} unit={k.unit} better={k.better} previousLabel="Vorperiode" /> : <p className="text-xs text-muted-foreground">Stichtag heute</p>}
                    {k.coverage && <p className="text-xs text-muted-foreground">{k.coverage}</p>}
                    {k.ignoresCategory && <p className="text-xs text-muted-foreground">ohne Warengruppenfilter</p>}
                    <span className="sr-only">Details anzeigen</span>
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>
        </section>
      ))}
      <p className="text-xs text-muted-foreground">Vergleich jeweils mit der {prevLabel}.</p>
      <Card>
        <CardHeader>
          <CardTitle>KPI-Katalog</CardTitle>
          <CardDescription>Formel und Datenherkunft aller Kennzahlen</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <THead><tr><TH>Kennzahl</TH><TH>Formel</TH><TH>Datenherkunft</TH></tr></THead>
            <TBody>
              {KPIS.map((k) => (
                <TR key={k.key}>
                  <TD className="align-top font-medium"><Link className="hover:underline" href={`/bi/${k.key}?${q}`}>{k.label}</Link></TD>
                  <TD className="align-top text-sm">{k.formula}</TD>
                  <TD className="align-top text-xs text-muted-foreground">{k.sources.join("; ")}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
