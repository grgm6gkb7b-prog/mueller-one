import type { Metadata } from "next";
import Link from "next/link";
import { BiFilterBar } from "@/components/bi/filter-bar";
import { periodLabel } from "@/components/bi/kpi-parts";
import { Forbidden } from "@/components/forbidden";
import { PurchasingTabs } from "@/components/purchasing/nav";
import { CriterionValue, GradeBadge, ScoreBar } from "@/components/purchasing/rating-parts";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { MIN_DOCUMENTS } from "@/modules/purchasing/rating-calc";
import { rankSuppliers } from "@/modules/purchasing/rating";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Lieferantenbewertung" };

export default async function SupplierRatingsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "purchase.read")) return <Forbidden />;
  const sp = await searchParams;
  const r = await rankSuppliers(ctx, { from: sp.from, to: sp.to });
  const q = new URLSearchParams({ from: r.filter.from, to: r.filter.to });
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Procurement"
        title="Lieferantenbewertung"
        description="Rangliste aus Termintreue, Mengentreue, Qualität und Rechnungstreue. Die Bewertung wird aus den Belegen berechnet und lässt sich bis zur einzelnen Bestellung, Lieferung oder Rechnung zurückverfolgen."
      />
      <PurchasingTabs current="/purchasing/ratings" />
      <BiFilterBar filter={{ ...r.filter, storeId: null, categoryId: null }} stores={[]} categories={[]} showStore={false} showCategory={false} label="Zeitraum der Bewertung" />
      <Card>
        <CardHeader>
          <CardTitle>Rangliste</CardTitle>
          <CardDescription>{periodLabel(r.filter)} · Notengrenzen: A ab 90, B ab 75 Punkten, darunter C. Mit weniger als {MIN_DOCUMENTS} Belegen ist eine Bewertung vorläufig und erhält keinen Rang.</CardDescription>
        </CardHeader>
        {r.rows.length === 0 ? (
          <EmptyState title="Keine Lieferungen oder Rechnungen im Zeitraum" />
        ) : (
          <Table scrollLabel="Rangliste der Lieferanten">
            <THead>
              <tr>
                <TH className="w-12 text-right">Rang</TH>
                <TH>Lieferant</TH>
                <TH>Note</TH>
                <TH>Punkte</TH>
                {r.criteria.map((c) => <TH key={c.key}>{c.label} <span className="font-normal text-muted-foreground">({c.weight})</span></TH>)}
                <TH className="text-right">Auffällig</TH>
              </tr>
            </THead>
            <TBody>
              {r.rows.map((row) => (
                <TR key={row.supplier.id}>
                  <TD className="text-right tabular-nums">{row.rank ?? "–"}</TD>
                  <TD>
                    <Link className="hover:underline" href={`/purchasing/ratings/${row.supplier.id}?${q}`}><span className="font-mono text-xs">{row.supplier.supplierNumber}</span> {row.supplier.name}</Link>
                    {!row.supplier.isActive && <Badge className="ml-1.5">deaktiviert</Badge>}
                  </TD>
                  <TD><GradeBadge grade={row.rating.grade} provisional={row.rating.provisional} /></TD>
                  <TD><ScoreBar score={row.rating.score} /></TD>
                  {row.rating.criteria.map((c) => <TD key={c.key}><CriterionValue c={c} /></TD>)}
                  <TD className="text-right tabular-nums">{row.rating.incidentCount}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
      <Card>
        <CardHeader><CardTitle>So wird bewertet</CardTitle><CardDescription>Gesamtpunktzahl = gewichtetes Mittel der Kriterien × 100. Kriterien ohne Daten im Zeitraum fallen heraus, ihr Gewicht verteilt sich anteilig auf die übrigen.</CardDescription></CardHeader>
        <CardContent>
          <dl className="grid gap-3 text-sm md:grid-cols-2">
            {r.criteria.map((c) => (
              <div key={c.key}>
                <dt className="font-medium">{c.label} <span className="font-normal text-muted-foreground">· Gewicht {c.weight}</span></dt>
                <dd className="text-muted-foreground">{c.formula}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}
