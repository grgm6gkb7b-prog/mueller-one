import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BiFilterBar } from "@/components/bi/filter-bar";
import { formatDay, formatKpi } from "@/components/bi/format";
import { DeltaBadge, periodLabel } from "@/components/bi/kpi-parts";
import { TrendChart } from "@/components/bi/trend-chart";
import { Forbidden } from "@/components/forbidden";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";
import type { BreakdownRow, Unit } from "@/modules/bi/catalog";
import { findKpi } from "@/modules/bi/catalog";
import { biDetail } from "@/modules/bi/service";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }): Promise<Metadata> {
  const { key } = await params;
  return { title: findKpi(key)?.label ?? "Kennzahl" };
}

const share = (s: string | null) => (s === null ? "" : `${(Number(s) * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 })} %`);

function Breakdown({ title, rows, unit, dimLabel }: { title: string; rows: BreakdownRow[]; unit: Unit; dimLabel: string }) {
  const showShare = rows.some((r) => r.share !== null);
  return (
    <Card className="h-fit">
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent className="p-0">
        {rows.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-muted-foreground">Keine Daten im Zeitraum.</p>
        ) : (
          <Table>
            <THead><tr><TH>{dimLabel}</TH><TH className="text-right">Wert</TH>{showShare && <TH className="text-right">Anteil</TH>}</tr></THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.id}>
                  <TD>{r.href ? <Link className="hover:underline" href={r.href}>{r.label}</Link> : r.label}</TD>
                  <TD className="whitespace-nowrap text-right tabular-nums">{formatKpi(r.value, unit)}</TD>
                  {showShare && <TD className="whitespace-nowrap text-right tabular-nums text-muted-foreground">{share(r.share)}</TD>}
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

export default async function KpiDetailPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<Record<string, string>> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "report.read")) return <Forbidden />;
  const { key } = await params;
  if (!findKpi(key)) notFound();
  const d = await biDetail(ctx, key, await searchParams);
  const k = d.card;
  const q = new URLSearchParams({ from: d.filter.from, to: d.filter.to, ...(d.filter.storeId ? { storeId: d.filter.storeId } : {}), ...(d.filter.categoryId ? { categoryId: d.filter.categoryId } : {}) }).toString();
  const trendData = d.trend?.points.map((p) => ({
    label: d.trend!.by === "week" ? formatDay(p.bucket).slice(0, 6) : new Date(`${p.bucket}T00:00:00Z`).toLocaleDateString("de-DE", { month: "short", year: "2-digit", timeZone: "UTC" }),
    title: d.trend!.by === "week" ? `Woche ab ${formatDay(p.bucket)}` : new Date(`${p.bucket}T00:00:00Z`).toLocaleDateString("de-DE", { month: "long", year: "numeric", timeZone: "UTC" }),
    value: p.value === null ? null : Number(p.value),
    raw: p.value,
  }));
  return (
    <div className="space-y-5">
      <Link href={`/bi?${q}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" aria-hidden /> Alle Kennzahlen</Link>
      <PageHeader eyebrow={`Auswertungen · ${k.group}`} title={k.label} description={k.period ? `Zeitraum ${periodLabel(d.filter)}` : "Stichtag heute"} />
      <BiFilterBar filter={d.filter} stores={d.stores} categories={d.categories} showCategory={Boolean(d.byCategory)} />
      <div className="grid gap-5 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <Card className="h-fit">
          <CardContent className="space-y-2">
            <p className="text-3xl font-semibold tabular-nums" data-testid="kpi-value">{formatKpi(k.value, k.unit)}</p>
            {k.period && <DeltaBadge value={k.value} previous={k.previous} unit={k.unit} better={k.better} previousLabel={`Vorperiode (${formatKpi(k.previous, k.unit)})`} />}
            {k.coverage && <p className="text-xs text-muted-foreground">{k.coverage}</p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Definition</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div><p className="text-muted-foreground">Formel</p><p>{k.formula}</p></div>
            <div><p className="text-muted-foreground">Datenherkunft</p><ul className="list-disc pl-5">{d.sources.map((s) => <li key={s}>{s}</li>)}</ul></div>
            {d.notes.length > 0 && <div><p className="text-muted-foreground">Annahmen und Grenzen</p><ul className="list-disc pl-5">{d.notes.map((s) => <li key={s}>{s}</li>)}</ul></div>}
          </CardContent>
        </Card>
      </div>
      {trendData && (
        <Card>
          <CardHeader>
            <CardTitle>Verlauf</CardTitle>
            <CardDescription>je {d.trend!.by === "week" ? "Woche (ab Montag)" : "Monat"}</CardDescription>
          </CardHeader>
          <CardContent>
            {trendData.every((p) => p.value === null || p.value === 0) ? <EmptyState title="Keine Daten im Zeitraum" /> : <TrendChart data={trendData} unit={k.unit} label={k.label} />}
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer text-muted-foreground">Werte als Tabelle</summary>
              <Table>
                <THead><tr><TH>{d.trend!.by === "week" ? "Woche ab" : "Monat"}</TH><TH className="text-right">{k.label}</TH></tr></THead>
                <TBody>{trendData.map((p) => <TR key={p.title}><TD>{p.title}</TD><TD className="text-right tabular-nums">{formatKpi(p.raw, k.unit)}</TD></TR>)}</TBody>
              </Table>
            </details>
          </CardContent>
        </Card>
      )}
      <div className="grid gap-5 lg:grid-cols-2">
        {d.byCategory && <Breakdown title="Nach Warengruppe" rows={d.byCategory} unit={k.unit} dimLabel="Warengruppe" />}
        {d.byStore.length > 0 && <Breakdown title="Nach Markt" rows={d.byStore} unit={k.unit} dimLabel="Markt" />}
        <Breakdown title={`Nach ${d.itemLabel} (Top 25)`} rows={d.byItem} unit={k.unit} dimLabel={d.itemLabel} />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Belege</CardTitle>
          <CardDescription>{d.recordCount === 0 ? "Keine Belege" : `${d.recordCount.toLocaleString("de-DE")} Belege${d.recordCount > d.records.length ? `, die neuesten ${d.records.length} angezeigt` : ""}. Wert je Beleg nach derselben Formel.`}</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {d.records.length > 0 && (
            <Table>
              <THead><tr><TH>Beleg</TH><TH>Datum</TH><TH className="text-right">Wert</TH></tr></THead>
              <TBody>
                {d.records.map((r) => (
                  <TR key={r.id}>
                    <TD>{r.href ? <Link className="hover:underline" href={r.href}>{r.label}</Link> : r.label}</TD>
                    <TD className="text-sm text-muted-foreground">{r.date ? formatDateTime(r.date) : "–"}</TD>
                    <TD className="text-right tabular-nums">{formatKpi(r.value, k.unit)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
