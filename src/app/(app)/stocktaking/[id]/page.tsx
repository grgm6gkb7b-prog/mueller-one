import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { Qty } from "@/components/inventory/nav";
import { CancelSessionButton, CountPanel, PostSessionForm, RecountForm } from "@/components/stocktaking/session-forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";
import { fmtEuro, INVENTORY_KIND_LABELS, SESSION_STATUS_LABELS, SESSION_STATUS_VARIANT } from "@/modules/inventory/labels";
import { getSession } from "@/modules/stocktaking/service";
import { hasPermission } from "@/server/authz/guard";
import { NotFoundError } from "@/server/errors";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Inventur" };

export default async function SessionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ filter?: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "stocktaking.count") && !hasPermission(ctx, "stocktaking.manage")) return <Forbidden />;
  const manager = hasPermission(ctx, "stocktaking.manage");
  const { id } = await params;
  const sp = await searchParams;
  let s: Awaited<ReturnType<typeof getSession>>;
  try {
    s = await getSession(ctx, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const counting = s.status === "COUNTING";
  const filter = sp.filter === "open" || sp.filter === "diff" ? sp.filter : "all";
  const items = s.items.filter((i) => (filter === "open" ? i.countedQuantity === null : filter === "diff" ? i.difference !== null && Number(i.difference) !== 0 : true));
  const filterLink = (f: string, label: string) => (
    <Link key={f} href={`/stocktaking/${s.id}${f === "all" ? "" : `?filter=${f}`}`} aria-current={filter === f ? "page" : undefined} className={filter === f ? "rounded-full border border-accent bg-accent-soft px-3 py-0.5" : "rounded-full border px-3 py-0.5 hover:bg-muted"}>{label}</Link>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href="/stocktaking" className="hover:underline">← Inventur</Link>}
        title={`${s.number} · ${s.title}`}
        description={`${INVENTORY_KIND_LABELS[s.kind]} · ${s.warehouseLabel}${s.categoryLabel ? ` · ${s.categoryLabel}` : ""} · Stichtag ${formatDateTime(s.cutoffAt)}${s.blind ? " · Blindzählung" : ""}`}
        actions={
          <div className="flex items-center gap-2">
            <Badge variant={SESSION_STATUS_VARIANT[s.status]}>{SESSION_STATUS_LABELS[s.status]}</Badge>
            {counting && manager && <CancelSessionButton sessionId={s.id} />}
          </div>
        }
      />
      {counting && <Alert variant="warning">Die Lagerplätze {s.locations.map((l) => l.code).join(", ")} sind bis zur Buchung gesperrt. Verkäufe und Wareneingänge dorthin warten so lange.</Alert>}
      {s.status === "POSTED" && <Alert variant="success" title={`Gebucht am ${formatDateTime(s.postedAt!)} von ${s.postedByName}`}>Differenzwert {fmtEuro(s.differenceValue)}. <Link className="underline" href="/inventory/journal?type=INVENTORY_ADJUSTMENT">Buchung im Journal</Link></Alert>}
      {s.status === "CANCELLED" && <Alert variant="info" title={`Abgebrochen am ${formatDateTime(s.cancelledAt!)} von ${s.cancelledByName}`}>Es wurde nichts gebucht.</Alert>}

      <div className={counting ? "grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]" : undefined}>
        <Card>
          <CardHeader className="flex-row flex-wrap items-center gap-3">
            <CardTitle>Positionen: {s.totals.counted} von {s.totals.items} gezählt</CardTitle>
            <nav className="ml-auto flex flex-wrap gap-1 text-sm" aria-label="Filter">
              {filterLink("all", "Alle")}
              {filterLink("open", `Ungezählt (${s.totals.uncounted})`)}
              {s.canSeeBook && filterLink("diff", `Mit Differenz (${s.totals.withDifference ?? 0})`)}
            </nav>
          </CardHeader>
          {counting && manager && <CardContent className="pb-2"><RecountForm sessionId={s.id} /></CardContent>}
          {items.length === 0 ? (
            <EmptyState title="Keine Positionen in dieser Ansicht" />
          ) : (
            <Table>
              <THead>
                <tr>
                  {counting && manager && <TH className="w-8"><span className="sr-only">Nachzählen</span></TH>}
                  <TH>Platz</TH><TH>Artikel</TH><TH className="text-right">Gezählt</TH>
                  {s.canSeeBook && <><TH className="text-right">Buchbestand</TH><TH className="text-right">Differenz</TH></>}
                  {manager && <TH className="text-right">Wert</TH>}
                </tr>
              </THead>
              <TBody>
                {items.map((i) => (
                  <TR key={i.id}>
                    {counting && manager && <TD><input type="checkbox" name="itemId" value={i.id} form="recount-form" aria-label={`${i.name} nachzählen`} className="size-4 accent-[var(--color-accent)]" /></TD>}
                    <TD className="font-medium">{i.locationCode}</TD>
                    <TD>
                      <span className="font-mono text-xs">{i.articleNumber}</span> {i.name}
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {i.addedDuringCount && <Badge variant="accent">beim Zählen gefunden</Badge>}
                        {i.countRound > 1 && <Badge variant="outline">Zählrunde {i.countRound}</Badge>}
                      </div>
                    </TD>
                    <TD className="text-right">{i.countedQuantity === null ? <span className="text-muted-foreground">offen</span> : <><Qty value={i.countedQuantity} unit={i.unit} />{i.lastCountedBy && <div className="text-xs text-muted-foreground">{i.lastCountedBy}</div>}</>}</TD>
                    {s.canSeeBook && (
                      <>
                        <TD className="text-right">{i.bookQuantity !== null && <Qty value={i.bookQuantity} unit={i.unit} />}</TD>
                        <TD className="text-right">{i.difference !== null ? <Qty value={i.difference} signed /> : "–"}</TD>
                      </>
                    )}
                    {manager && <TD className="text-right tabular-nums">{fmtEuro(i.differenceValue)}</TD>}
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
        {counting && (
          <div className="space-y-5">
            <Card>
              <CardHeader><CardTitle>Zählen</CardTitle></CardHeader>
              <CardContent><CountPanel sessionId={s.id} locations={s.locations.map((l) => ({ id: l.id, label: l.code }))} /></CardContent>
            </Card>
            {manager && (
              <Card>
                <CardHeader><CardTitle>Auswerten und buchen</CardTitle></CardHeader>
                <CardContent className="space-y-3">
                  <dl className="grid grid-cols-2 gap-1 text-sm">
                    <dt className="text-muted-foreground">Differenzwert</dt><dd className="text-right tabular-nums">{fmtEuro(s.totals.differenceValue)}</dd>
                    <dt className="text-muted-foreground">Vier-Augen-Schwelle</dt><dd className="text-right tabular-nums">{fmtEuro(s.totals.threshold)}</dd>
                  </dl>
                  <PostSessionForm sessionId={s.id} uncounted={s.totals.uncounted} needsSecondPerson={Boolean(s.totals.needsSecondPerson)} isCreator={s.createdById === ctx.userId} />
                </CardContent>
              </Card>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
