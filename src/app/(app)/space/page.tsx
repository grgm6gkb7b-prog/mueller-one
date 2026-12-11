import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { FloorPlan } from "@/components/space/floor-plan";
import { FixtureDialog, FloorDialog } from "@/components/space/forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { fmtEuro } from "@/modules/inventory/labels";
import { ADVICE_LABELS, FIXTURE_TYPE_LABELS } from "@/modules/space/labels";
import { fixtureFormOptions, getSpaceOverview } from "@/modules/space/service";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Flächenmanagement" };

const qty = (v: string | number) => Number(v).toLocaleString("de-DE", { maximumFractionDigits: 2 });

export default async function SpacePage({ searchParams }: { searchParams: Promise<{ storeId?: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "space.read")) return <Forbidden />;
  const sp = await searchParams;
  const o = await getSpaceOverview(ctx, { storeId: sp.storeId });
  const canManage = hasPermission(ctx, "space.manage");
  const options = canManage ? await fixtureFormOptions(ctx, o.store.id) : null;
  const conflicts = o.fixtures.filter((f) => f.overlapsWith.length || f.outsideFloor);
  const kpis: [string, string][] = [
    ["Regale", String(o.kpis.fixtures)],
    ["Frontlänge", `${qty(o.kpis.frontMeters)} m`],
    ["Regalmeter (alle Böden)", `${qty(o.kpis.shelfMeters)} m`],
    ["Platzierte Artikel", `${o.kpis.placedProducts} · ${o.kpis.facings} Facings`],
    ["Umsatz je Meter (90 Tage)", fmtEuro(o.kpis.revenuePerMeter)],
  ];
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Space Management"
        title="Flächen und Regale"
        description={`Marktplan ${o.store.name}: Regale, Böden und Facings. Bewertet wird die Regalkapazität gegen den Absatz der letzten ${o.rules.salesDays} Tage.`}
        actions={
          canManage && options ? (
            <div className="flex flex-wrap gap-2">
              <FloorDialog storeId={o.store.id} floor={o.store.floor} />
              <FixtureDialog storeId={o.store.id} categories={options.categories} locations={options.locations} />
            </div>
          ) : undefined
        }
      />
      {o.stores.length > 1 && (
        <nav className="flex flex-wrap gap-1 text-sm" aria-label="Markt">
          {o.stores.map((s) => (
            <Link key={s.id} href={`/space?storeId=${s.id}`} aria-current={s.id === o.store.id ? "page" : undefined} className={cn("rounded-full border px-3 py-0.5", s.id === o.store.id ? "border-accent bg-accent-soft" : "hover:bg-muted")}>{s.code} {s.name}</Link>
          ))}
        </nav>
      )}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {kpis.map(([label, value]) => (
          <li key={label} className="rounded-lg border bg-card p-3">
            <span className="block text-xs text-muted-foreground">{label}</span>
            <span className="block text-lg font-semibold tabular-nums">{value}</span>
          </li>
        ))}
      </ul>
      {conflicts.length > 0 && (
        <Alert variant="danger" title="Regale passen nicht in den Plan">
          <ul className="list-disc pl-5">
            {conflicts.map((f) => <li key={f.id}>{f.code}: {[f.overlapsWith.length ? `überschneidet ${f.overlapsWith.join(", ")}` : null, f.outsideFloor ? "liegt außerhalb der Grundfläche" : null].filter(Boolean).join(", ")}</li>)}
          </ul>
        </Alert>
      )}
      {!o.store.floor && o.fixtures.length > 0 && <Alert variant="info">Die Grundfläche des Marktes ist noch nicht erfasst. Der Plan zeigt nur die Regale.</Alert>}

      <Card>
        <CardHeader>
          <CardTitle>Marktplan</CardTitle>
          <CardDescription>Draufsicht. Regal anklicken für Böden und Platzierungen. Gelb: Facing-Hinweise, rot: Überschneidung oder außerhalb der Fläche.</CardDescription>
        </CardHeader>
        <CardContent>
          {o.fixtures.length === 0 ? <EmptyState title="Noch keine Regale" description={canManage ? "Lege oben rechts das erste Regal an." : undefined} /> : <FloorPlan fixtures={o.fixtures} floor={o.store.floor} />}
        </CardContent>
      </Card>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Facing-Hinweise ({o.issues.length})</CardTitle>
            <CardDescription>Reichweite unter {o.rules.minReachDays} Tagen: zu wenige Facings. Über {o.rules.maxReachDays} Tagen bei mehr als einem Facing: zu viele. Vorschlag für {o.rules.targetReachDays} Tage.</CardDescription>
          </CardHeader>
          {o.issues.length === 0 ? (
            <EmptyState title="Keine Hinweise" />
          ) : (
            <Table>
              <THead><tr><TH>Artikel</TH><TH>Regal</TH><TH className="text-right">Absatz/Tag</TH><TH className="text-right">Kapazität</TH><TH className="text-right">Reichweite</TH><TH>Hinweis</TH></tr></THead>
              <TBody>
                {o.issues.map((i) => (
                  <TR key={i.productId}>
                    <TD><Link className="hover:underline" href={`/products/${i.productId}`}><span className="font-mono text-xs">{i.articleNumber}</span> {i.name}</Link></TD>
                    <TD className="font-mono text-xs">{i.fixtures.join(", ")}</TD>
                    <TD className="text-right tabular-nums">{qty(i.dailySales)}</TD>
                    <TD className="text-right tabular-nums">{i.capacity} ({i.facings} F.)</TD>
                    <TD className="text-right tabular-nums">{i.reachDays === null ? "–" : `${qty(i.reachDays)} T.`}</TD>
                    <TD><Badge variant={i.advice === "LOW" ? "warning" : i.advice === "NOT_SALEABLE" ? "danger" : "neutral"}>{ADVICE_LABELS[i.advice]}</Badge>{i.suggestedFacings !== null && <div className="text-xs text-muted-foreground">Vorschlag {i.suggestedFacings} Facings</div>}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Verkauft, aber ohne Regalplatz ({o.kpis.unplaced})</CardTitle>
            <CardDescription>Artikel mit Absatz in den letzten {o.rules.salesDays} Tagen, die in diesem Markt auf keinem Regal stehen.</CardDescription>
          </CardHeader>
          {o.unplaced.length === 0 ? (
            <EmptyState title="Alle verkauften Artikel sind platziert" />
          ) : (
            <Table>
              <THead><tr><TH>Artikel</TH><TH className="text-right">Absatz</TH><TH className="text-right">Umsatz</TH><TH className="text-right">Freier Bestand</TH></tr></THead>
              <TBody>
                {o.unplaced.map((u) => (
                  <TR key={u.productId}>
                    <TD><Link className="hover:underline" href={`/products/${u.productId}`}><span className="font-mono text-xs">{u.articleNumber}</span> {u.name}</Link></TD>
                    <TD className="text-right tabular-nums">{qty(u.sold)}</TD>
                    <TD className="text-right tabular-nums">{fmtEuro(u.revenue)}</TD>
                    <TD className="text-right tabular-nums">{qty(u.freeStock)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
      </div>

      {o.fixtures.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Regale</CardTitle></CardHeader>
          <Table>
            <THead><tr><TH>Regal</TH><TH>Art</TH><TH>Warengruppe</TH><TH className="text-right">Breite</TH><TH className="text-right">Böden</TH><TH className="text-right">Artikel</TH><TH className="text-right">Facings</TH><TH className="text-right">Umsatz 90 T.</TH><TH className="text-right">je Meter</TH><TH>Status</TH></tr></THead>
            <TBody>
              {o.fixtures.map((f) => (
                <TR key={f.id}>
                  <TD><Link className="hover:underline" href={`/space/fixtures/${f.id}`}><span className="font-mono text-xs">{f.code}</span> {f.name}</Link></TD>
                  <TD className="text-xs">{FIXTURE_TYPE_LABELS[f.type]}</TD>
                  <TD className="text-xs">{f.categoryName ?? "–"}</TD>
                  <TD className="text-right tabular-nums">{qty(f.widthCm / 100)} m</TD>
                  <TD className="text-right tabular-nums">{f.shelfCount}</TD>
                  <TD className="text-right tabular-nums">{f.placements}</TD>
                  <TD className="text-right tabular-nums">{f.facings}</TD>
                  <TD className="text-right tabular-nums">{fmtEuro(f.revenue)}</TD>
                  <TD className="text-right tabular-nums">{fmtEuro(f.revenuePerMeter)}</TD>
                  <TD>
                    {!f.isActive && <Badge variant="outline">deaktiviert</Badge>}
                    {f.warnings > 0 && <Badge variant="warning">{f.warnings} Hinweise</Badge>}
                    {(f.overlapsWith.length > 0 || f.outsideFloor) && <Badge variant="danger">Lage prüfen</Badge>}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
    </div>
  );
}
