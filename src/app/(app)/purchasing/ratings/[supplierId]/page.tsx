import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BiFilterBar } from "@/components/bi/filter-bar";
import { periodLabel } from "@/components/bi/kpi-parts";
import { TrendChart } from "@/components/bi/trend-chart";
import { Forbidden } from "@/components/forbidden";
import { PurchasingTabs } from "@/components/purchasing/nav";
import { CriterionValue, fmtScore, GradeBadge, INCIDENT_LABELS, ScoreBar } from "@/components/purchasing/rating-parts";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { fmtEuro } from "@/modules/inventory/labels";
import type { Incident } from "@/modules/purchasing/rating-calc";
import { supplierRating } from "@/modules/purchasing/rating";
import { hasPermission } from "@/server/authz/guard";
import { NotFoundError } from "@/server/errors";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Lieferantenbewertung" };

const HREF: Record<Incident["ref"]["type"], (id: string) => string> = {
  order: (id) => `/purchasing/${id}`,
  receipt: (id) => `/goods-receipts/${id}`,
  return: (id) => `/returns/supplier/${id}`,
  invoice: (id) => `/purchasing/invoices/${id}`,
};
const fmtDay = (d: string) => d.split("-").reverse().join(".");
const monthLong = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("de-DE", { month: "long", year: "numeric", timeZone: "UTC" });
const monthShort = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("de-DE", { month: "short", year: "2-digit", timeZone: "UTC" });

export default async function SupplierRatingPage({ params, searchParams }: { params: Promise<{ supplierId: string }>; searchParams: Promise<Record<string, string>> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "purchase.read")) return <Forbidden />;
  const { supplierId } = await params;
  const sp = await searchParams;
  const d = await supplierRating(ctx, supplierId, { from: sp.from, to: sp.to }).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const { rating: r, supplier: s } = d;
  const trend = d.trend.map((t) => ({ label: monthShort(t.month), title: monthLong(t.month), value: t.score === null ? null : Number(t.score), raw: t.score }));
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href={`/purchasing/ratings?from=${d.filter.from}&to=${d.filter.to}`} className="hover:underline">Lieferantenbewertung</Link>}
        title={`${s.supplierNumber} ${s.name}`}
        description={`Bewertung ${periodLabel(d.filter)} aus ${r.documents} ${r.documents === 1 ? "Beleg" : "Belegen"}.`}
        actions={hasPermission(ctx, "supplier.read") ? <Link className="inline-flex h-9 items-center rounded-md border px-3 text-sm hover:bg-muted" href={`/suppliers/${s.id}`}>Lieferantenstamm</Link> : undefined}
      />
      <PurchasingTabs current="/purchasing/ratings" />
      <BiFilterBar filter={{ ...d.filter, storeId: null, categoryId: null }} stores={[]} categories={[]} showStore={false} showCategory={false} label="Zeitraum der Bewertung" />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
        <Card>
          <CardHeader><CardDescription>Gesamt</CardDescription><CardTitle className="text-2xl tabular-nums">{fmtScore(r.score)} <span className="text-sm font-normal text-muted-foreground">von 100</span></CardTitle></CardHeader>
          <CardContent><GradeBadge grade={r.grade} provisional={r.provisional} /></CardContent>
        </Card>
        {r.criteria.map((c) => (
          <Card key={c.key}>
            <CardHeader><CardDescription>{c.label} · Gewicht {c.weight}</CardDescription><CardTitle className="text-xl"><CriterionValue c={c} /></CardTitle></CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              {c.key === "onTime" && (r.avgDelayDays ? `Verspätete Lieferungen im Schnitt ${Number(r.avgDelayDays).toLocaleString("de-DE")} Tage` : "Keine Verspätung")}
              {c.key === "invoice" && `Abweichungen gesamt ${fmtEuro(r.invoiceDeviationAmount)}`}
              {c.key === "quantity" && "Genau die Sollmenge geliefert"}
              {c.key === "quality" && "Ohne Beschädigung, Zurückweisung oder Mängelretoure"}
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_26rem]">
        <Card className="h-fit">
          <CardHeader><CardTitle>Auffälligkeiten</CardTitle><CardDescription>Jede Abweichung mit Beleg, neueste zuerst.</CardDescription></CardHeader>
          {r.incidents.length === 0 ? (
            <EmptyState title="Keine Auffälligkeiten im Zeitraum" />
          ) : (
            <Table scrollLabel="Auffälligkeiten">
              <THead><tr><TH>Datum</TH><TH>Art</TH><TH>Beleg</TH><TH>Abweichung</TH></tr></THead>
              <TBody>
                {r.incidents.map((i, n) => (
                  <TR key={`${i.ref.id}-${n}`}>
                    <TD className="whitespace-nowrap tabular-nums">{fmtDay(i.day)}</TD>
                    <TD><Badge variant={i.kind === "LATE" || i.kind === "INVOICE" ? "warning" : "danger"}>{INCIDENT_LABELS[i.kind]}</Badge></TD>
                    <TD className="whitespace-nowrap"><Link className="font-mono text-xs hover:underline" href={HREF[i.ref.type](i.ref.id)}>{i.document}</Link></TD>
                    <TD>{i.message}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
        <Card className="h-fit">
          <CardHeader><CardTitle>Verlauf</CardTitle><CardDescription>Punktzahl je Monat, zwölf Monate bis {fmtDay(d.filter.to)}</CardDescription></CardHeader>
          <CardContent>
            {trend.every((t) => t.value === null) ? <EmptyState title="Keine Daten im Verlauf" /> : <TrendChart data={trend} unit="POINTS" label="Punktzahl" max={100} />}
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer text-muted-foreground">Werte als Tabelle</summary>
              <Table>
                <THead><tr><TH>Monat</TH><TH>Punkte</TH><TH className="text-right">Belege</TH></tr></THead>
                <TBody>{d.trend.map((t) => <TR key={t.month}><TD>{monthLong(t.month)}</TD><TD><ScoreBar score={t.score} /></TD><TD className="text-right tabular-nums">{t.documents}</TD></TR>)}</TBody>
              </Table>
            </details>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
