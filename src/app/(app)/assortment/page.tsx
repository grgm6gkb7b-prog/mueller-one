import type { Metadata } from "next";
import Link from "next/link";
import { ApplyClassesDialog } from "@/components/assortment/forms";
import { AssortmentTabs, Sparkline } from "@/components/assortment/nav";
import { Forbidden } from "@/components/forbidden";
import { Qty } from "@/components/inventory/nav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, EmptyState, PageHeader } from "@/components/ui/feedback";
import { Input, NativeSelect } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn, formatDateTime } from "@/lib/utils";
import { fmtEuro } from "@/modules/inventory/labels";
import { buildAssortmentAnalysis } from "@/modules/assortment/service";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Sortimentsanalyse" };

const VIEWS = [
  { key: "ALL", label: "Alle Artikel" },
  { key: "CHANGES", label: "Klasse geändert" },
  { key: "SLOW", label: "Langsamdreher" },
  { key: "NO_SALES", label: "Ohne Absatz" },
] as const;
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("de-DE");
const pct = (v: string) => `${Number(v).toLocaleString("de-DE", { maximumFractionDigits: 1 })} %`;
const CLASS_VARIANT = { A: "success", B: "accent", C: "neutral" } as const;

type SP = { view?: string; cell?: string; abc?: string; categoryId?: string; q?: string };

export default async function AssortmentPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "assortment.read")) return <Forbidden />;
  const sp = await searchParams;
  const a = await buildAssortmentAnalysis(ctx, sp);
  const view = VIEWS.find((v) => v.key === sp.view)?.key ?? "ALL";
  const canManage = hasPermission(ctx, "assortment.manage");
  const categories = [...new Map(a.items.filter((i) => i.categoryId).map((i) => [i.categoryId!, i.category ?? ""])).entries()].sort((x, y) => x[1].localeCompare(y[1]));
  const link = (patch: Partial<SP>) => {
    const p = new URLSearchParams(Object.entries({ ...sp, ...patch }).filter(([, v]) => v) as [string, string][]);
    return `/assortment${p.size ? `?${p}` : ""}`;
  };
  const filteredChanged = a.filtered.filter((i) => i.changed).map((i) => i.productId);
  const isFiltered = Boolean(sp.cell || sp.abc || sp.categoryId || sp.q || view !== "ALL");
  const shown = a.filtered.slice(0, 500);
  const kpis: [string, string, string?][] = [
    ["Artikel analysiert", String(a.totals.products)],
    ["Umsatz im Zeitraum", fmtEuro(a.totals.revenue), "zu heutigen Verkaufspreisen"],
    ["Langsamdreher", String(a.totals.slowMovers), `${fmtEuro(a.totals.slowMoverValue)} Lagerwert`],
    ["Klasse geändert", String(a.totals.changed), "gegenüber dem Artikelstamm"],
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Assortment Management"
        title="Sortimentsanalyse"
        description={`ABC nach Umsatz, XYZ nach Gleichmäßigkeit des Absatzes, Langsamdreher nach letztem Verkauf. Zeitraum ${fmtDate(a.periodFrom)} bis ${fmtDate(a.periodTo)} (${a.settings.periodCount} Perioden zu 30 Tagen), berechnet aus dem Bestandsbuch.`}
        actions={
          <div className="flex flex-wrap items-start gap-2">
            <Button variant="outline" asChild>
              <a href={`/api/v1/assortment/export?${new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][])}`}>CSV-Export</a>
            </Button>
            {canManage && <ApplyClassesDialog changed={a.totals.changed} productIds={isFiltered ? filteredChanged : null} />}
          </div>
        }
      />
      <AssortmentTabs current={view === "SLOW" ? "/assortment?view=SLOW" : "/assortment"} />

      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {kpis.map(([label, value, hint]) => (
          <li key={label} className="rounded-lg border bg-card p-3">
            <span className="block text-xs text-muted-foreground">{label}</span>
            <span className="block text-2xl font-semibold tabular-nums">{value}</span>
            {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
          </li>
        ))}
      </ul>

      {a.totals.withoutValue > 0 && <Alert variant="warning" title="Artikel ohne Bewertung">{a.totals.withoutValue} Artikel mit Absatz haben weder einen Verkaufspreis noch einen Einstandspreis und zählen deshalb als C.</Alert>}
      {a.totals.shortHistory > 0 && (
        <Alert variant="info" title="Kurze Absatzhistorie">
          Bei {a.totals.shortHistory} Artikeln reicht die Historie (unter drei Perioden) noch nicht für eine XYZ-Klasse. Sie bleibt offen, und bei der Übernahme bleibt der bisherige Wert stehen.
        </Alert>
      )}
      {a.lastRun && <p className="text-sm text-muted-foreground">Zuletzt übernommen am {formatDateTime(a.lastRun.createdAt)} von {a.lastRun.createdByName}: {a.lastRun.changedCount} von {a.lastRun.analyzedCount} Artikeln geändert.</p>}

      {view !== "SLOW" && (
        <Card>
          <CardHeader>
            <CardTitle>ABC/XYZ-Matrix</CardTitle>
            <CardDescription>Anzahl Artikel und Umsatzanteil je Feld. Ein Feld anklicken filtert die Liste. Die Empfehlungen sind Hinweise, keine Automatik.</CardDescription>
          </CardHeader>
          <CardContent>
            <table className="w-full table-fixed border-separate border-spacing-1 text-sm">
              <caption className="sr-only">ABC/XYZ-Matrix</caption>
              <thead>
                <tr>
                  <th scope="col" className="w-12" />
                  {(["X", "Y", "Z"] as const).map((x) => (
                    <th key={x} scope="col" className="text-left font-medium">{x} <span className="font-normal text-muted-foreground">{x === "X" ? "gleichmäßig" : x === "Y" ? "schwankend" : "unregelmäßig"}</span></th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(["A", "B", "C"] as const).map((abc) => (
                  <tr key={abc}>
                    <th scope="row" className="text-left align-top font-medium">{abc}{a.unclassified[abc] > 0 && <div className="text-xs font-normal text-muted-foreground">+{a.unclassified[abc]} offen</div>}</th>
                    {(["X", "Y", "Z"] as const).map((x) => {
                      const m = a.matrix.find((c) => c.cell === `${abc}${x}`)!;
                      const active = sp.cell === m.cell;
                      return (
                        <td key={x} className="align-top">
                          <Link href={link({ cell: active ? undefined : m.cell, view: undefined })} aria-current={active ? "true" : undefined} title={m.advice} className={cn("block h-full rounded-md border p-2 hover:bg-muted", active && "border-accent bg-accent-soft")}>
                            <span className="flex items-baseline justify-between gap-2">
                              <span className="font-semibold">{m.cell}</span>
                              <span className="tabular-nums">{m.count} Art.</span>
                            </span>
                            <span className="block text-xs tabular-nums text-muted-foreground">{pct(m.sharePercent)} Umsatz</span>
                            <span className="mt-1 hidden text-xs text-muted-foreground lg:block">{m.advice}</span>
                          </Link>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex-row flex-wrap items-center gap-3">
          <CardTitle>{view === "SLOW" ? "Langsamdreher nach gebundenem Kapital" : "Artikel nach Umsatzrang"}</CardTitle>
          <form className="ml-auto flex flex-wrap gap-2" action="/assortment">
            {view !== "ALL" && <input type="hidden" name="view" value={view} />}
            {sp.cell && <input type="hidden" name="cell" value={sp.cell} />}
            <NativeSelect name="categoryId" defaultValue={sp.categoryId ?? ""} aria-label="Warengruppe" className="h-8 w-48">
              <option value="">Alle Warengruppen</option>
              {categories.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </NativeSelect>
            <Input name="q" defaultValue={sp.q ?? ""} placeholder="Artikelnummer oder Name" aria-label="Artikel suchen" className="h-8 w-52" />
            <Button type="submit" size="sm" variant="outline">Filtern</Button>
          </form>
          <nav className="flex w-full flex-wrap gap-1 text-sm" aria-label="Ansicht">
            {VIEWS.map((v) => (
              <Link key={v.key} href={link({ view: v.key === "ALL" ? undefined : v.key })} aria-current={view === v.key ? "page" : undefined} className={cn("rounded-full border px-3 py-0.5", view === v.key ? "border-accent bg-accent-soft" : "hover:bg-muted")}>{v.label}</Link>
            ))}
            {isFiltered && <Link href="/assortment" className="px-2 py-0.5 text-muted-foreground underline">Filter zurücksetzen</Link>}
          </nav>
        </CardHeader>
        {shown.length === 0 ? (
          <EmptyState title="Keine Artikel" description={view === "SLOW" ? `Kein Artikel mit Bestand ist seit ${a.settings.slowMoverDays} Tagen ohne Verkauf.` : undefined} />
        ) : (
          <Table>
            <THead>
              <tr>
                <TH className="w-12 text-right">Rang</TH><TH>Artikel</TH><TH className="text-right">Absatz</TH><TH className="text-right">Umsatz</TH><TH className="text-right">kumuliert</TH>
                <TH>Klasse</TH><TH>Verlauf</TH><TH className="text-right">Bestand</TH><TH className="text-right">Reichweite</TH><TH>Letzter Verkauf</TH>
              </tr>
            </THead>
            <TBody>
              {shown.map((i) => (
                <TR key={i.productId}>
                  <TD className="text-right tabular-nums">{i.rank}</TD>
                  <TD>
                    <Link className="hover:underline" href={`/products/${i.productId}`}><span className="font-mono text-xs">{i.articleNumber}</span> {i.name}</Link>
                    <div className="text-xs text-muted-foreground">{i.category ?? "ohne Warengruppe"}{i.status === "PHASE_OUT" && " · Auslaufartikel"}{i.status === "BLOCKED" && " · gesperrt"}</div>
                  </TD>
                  <TD className="text-right"><Qty value={i.sold} unit={i.unit} /></TD>
                  <TD className="text-right tabular-nums">
                    {fmtEuro(i.revenue)}
                    {i.valueBasis === "COST" && <div className="text-xs text-muted-foreground">zum EK</div>}
                    {i.valueBasis === "NONE" && Number(i.sold) > 0 && <div className="text-xs text-warning">ohne Preis</div>}
                  </TD>
                  <TD className="text-right tabular-nums text-muted-foreground">{pct(i.cumulativePercent)}</TD>
                  <TD className="whitespace-nowrap">
                    <Badge variant={CLASS_VARIANT[i.abc]}>{i.abc}{i.xyz ?? "?"}</Badge>
                    {i.changed && <div className="text-xs text-muted-foreground">bisher {i.currentAbc ?? "–"}{i.currentXyz ?? "–"}</div>}
                    {i.xyzReason === "SHORT_HISTORY" && <div className="text-xs text-muted-foreground">XYZ offen</div>}
                  </TD>
                  <TD><Sparkline values={i.series} label={`Absatzverlauf ${i.name}${i.cv ? `, Variationskoeffizient ${i.cv.replace(".", ",")}` : ""}`} /></TD>
                  <TD className="text-right">
                    <Qty value={i.stock} unit={i.unit} />
                    {i.stockValue && Number(i.stock) > 0 && <div className="text-xs tabular-nums text-muted-foreground">{fmtEuro(i.stockValue)}</div>}
                  </TD>
                  <TD className="text-right tabular-nums">{i.coverageDays === null ? (Number(i.stock) > 0 ? "∞" : "–") : `${i.coverageDays} Tg.`}</TD>
                  <TD>
                    {i.lastSaleAt ? fmtDate(i.lastSaleAt) : "nie"}
                    {i.slowMover && <div><Badge variant="warning">Langsamdreher</Badge></div>}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
        {a.filtered.length > shown.length && <CardContent className="text-sm text-muted-foreground">{shown.length} von {a.filtered.length} Artikeln angezeigt. Alle Zeilen stehen im CSV-Export.</CardContent>}
      </Card>
    </div>
  );
}
