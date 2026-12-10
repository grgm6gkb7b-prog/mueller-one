import { ArrowLeftRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { InventoryTabs, Qty } from "@/components/inventory/nav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, EmptyState, PageHeader } from "@/components/ui/feedback";
import { NativeSelect } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { STOCK_FILTER_LABELS } from "@/modules/inventory/schema";
import { listStock } from "@/modules/inventory/service";
import { hasPermission } from "@/server/authz/guard";
import { db } from "@/server/db";
import { AppError } from "@/server/errors";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Bestand" };

type SP = Record<string, string | undefined>;

export default async function InventoryPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "inventory.read")) return <Forbidden />;
  const sp = await searchParams;
  const query = Object.fromEntries(Object.entries(sp).filter(([, v]) => v)) as Record<string, string>;
  let result: Awaited<ReturnType<typeof listStock>> | null = null;
  let error: string | null = null;
  try {
    result = await listStock(ctx, query);
  } catch (e) {
    error = e instanceof AppError ? e.message : "Die Bestandsübersicht konnte nicht geladen werden.";
  }
  const warehouses = await db.warehouse.findMany({ where: { store: { organizationId: ctx.organizationId } }, include: { store: true }, orderBy: [{ store: { code: "asc" } }, { code: "asc" }] });
  const href = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams(query);
    for (const [k, v] of Object.entries(patch)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    const s = p.toString();
    return s ? `/inventory?${s}` : "/inventory";
  };
  const filter = (sp.filter ?? "ALL") as keyof typeof STOCK_FILTER_LABELS;
  const totalPages = result ? Math.max(1, Math.ceil(result.total / result.pageSize)) : 1;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Inventory Management"
        title="Bestände"
        description="Buchbestand ist die Summe aller Bestandsarten. Frei verfügbar ist, was weder reserviert, gesperrt noch beschädigt ist. Jede Änderung ist eine Buchung im unveränderlichen Ledger."
        actions={
          hasPermission(ctx, "inventory.post") && (
            <Button variant="accent" asChild>
              <Link href="/inventory/post"><ArrowLeftRight /> Buchung erfassen</Link>
            </Button>
          )
        }
      />
      <InventoryTabs current="/inventory" />
      {result && (
        <nav aria-label="Bestandsfilter" className="flex flex-wrap gap-2">
          {(Object.keys(STOCK_FILTER_LABELS) as (keyof typeof STOCK_FILTER_LABELS)[]).map((f) => (
            <Link
              key={f}
              href={href({ filter: f === "ALL" ? undefined : f, page: undefined })}
              aria-current={filter === f ? "page" : undefined}
              className={cn("inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm", filter === f ? "border-accent bg-accent-soft font-medium" : "bg-card hover:bg-muted")}
            >
              {STOCK_FILTER_LABELS[f]}
              <span className={cn("text-xs tabular-nums", (f === "NEGATIVE" || f === "BELOW_MIN") && result.counts[f] > 0 ? "font-semibold text-danger" : "text-muted-foreground")}>{result.counts[f]}</span>
            </Link>
          ))}
        </nav>
      )}
      <form method="get" className="grid gap-2 rounded-lg border bg-card p-3 sm:grid-cols-[2fr_1.4fr_auto]" aria-label="Bestand filtern">
        {sp.filter && <input type="hidden" name="filter" value={sp.filter} />}
        <input name="q" type="search" defaultValue={sp.q ?? ""} placeholder="Artikelnummer, Bezeichnung oder Barcode" aria-label="Suchbegriff" className="h-9 rounded-md border border-input bg-card px-3 text-sm" />
        <NativeSelect name="warehouseId" defaultValue={sp.warehouseId ?? ""} aria-label="Lager">
          <option value="">Alle Lager</option>
          {warehouses.map((w) => <option key={w.id} value={w.id}>{w.store.code} · {w.name}</option>)}
        </NativeSelect>
        <div className="flex gap-2">
          <Button type="submit">Filtern</Button>
          <Button variant="ghost" asChild><Link href="/inventory">Zurücksetzen</Link></Button>
        </div>
      </form>
      {error && <Alert variant="danger" title="Fehler">{error}</Alert>}
      {result && (
        <div className="rounded-lg border bg-card">
          {result.items.length === 0 ? (
            <EmptyState title="Keine Bestände" description={filter === "ALL" ? "Es gibt noch keine Bestände. Bestand entsteht durch Wareneingang, Anfangsbestand oder Inventur." : "Für diese Auswahl gibt es keine Treffer."} />
          ) : (
            <Table>
              <THead>
                <tr>
                  <TH>Artikelnr.</TH>
                  <TH>Bezeichnung</TH>
                  <TH className="text-right">Buchbestand</TH>
                  <TH className="text-right">Frei</TH>
                  <TH className="text-right">Reserviert</TH>
                  <TH className="text-right">Gesperrt</TH>
                  <TH className="text-right">Beschädigt</TH>
                  <TH className="text-right">Mindestbestand</TH>
                </tr>
              </THead>
              <TBody>
                {result.items.map((i) => (
                  <TR key={i.id}>
                    <TD className="font-mono text-xs"><Link className="hover:underline" href={`/inventory/${i.id}`}>{i.articleNumber}</Link></TD>
                    <TD>
                      <Link className="font-medium hover:underline" href={`/inventory/${i.id}`}>{i.name}</Link>
                      <div className="text-xs text-muted-foreground">{i.locations} Lagerplatz/-plätze</div>
                    </TD>
                    <TD className="text-right"><Qty value={i.book} unit={i.unit} /></TD>
                    <TD className="text-right"><Qty value={i.free} /></TD>
                    <TD className="text-right"><Qty value={i.reserved} /></TD>
                    <TD className="text-right"><Qty value={i.blocked} /></TD>
                    <TD className="text-right"><Qty value={i.damaged} /></TD>
                    <TD className="text-right">
                      {i.minStock ? <Qty value={i.minStock} /> : <span className="text-muted-foreground">–</span>}
                      {i.belowMin && <Badge variant="warning" className="ml-1.5">unter Minimum</Badge>}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
          <nav className="flex items-center justify-between gap-2 border-t px-3 py-2 text-sm" aria-label="Seitennavigation">
            <span className="text-muted-foreground">{result.total.toLocaleString("de-DE")} Artikel · Seite {result.page} von {totalPages}</span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" asChild>{result.page > 1 ? <Link href={href({ page: String(result.page - 1) })}>Zurück</Link> : <span aria-disabled className="opacity-50">Zurück</span>}</Button>
              <Button variant="outline" size="sm" asChild>{result.page < totalPages ? <Link href={href({ page: String(result.page + 1) })}>Weiter</Link> : <span aria-disabled className="opacity-50">Weiter</span>}</Button>
            </div>
          </nav>
        </div>
      )}
    </div>
  );
}
