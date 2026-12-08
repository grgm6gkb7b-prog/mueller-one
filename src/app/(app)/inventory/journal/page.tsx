import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { ReverseButton } from "@/components/inventory/actions";
import { InventoryTabs, Qty } from "@/components/inventory/nav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, EmptyState, PageHeader } from "@/components/ui/feedback";
import { NativeSelect } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";
import { BUCKET_LABELS, POSTING_TYPE_LABELS, POSTING_TYPES } from "@/modules/inventory/labels";
import { listPostings } from "@/modules/inventory/service";
import { hasPermission } from "@/server/authz/guard";
import { AppError } from "@/server/errors";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Buchungsjournal" };

export default async function JournalPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "inventory.read")) return <Forbidden />;
  const sp = await searchParams;
  const query = Object.fromEntries(Object.entries(sp).filter(([, v]) => v)) as Record<string, string>;
  let result: Awaited<ReturnType<typeof listPostings>> | null = null;
  let error: string | null = null;
  try {
    result = await listPostings(ctx, query);
  } catch (e) {
    error = e instanceof AppError ? e.message : "Das Journal konnte nicht geladen werden.";
  }
  const canReverse = hasPermission(ctx, "inventory.reverse");
  const page = (n: number) => `/inventory/journal?${new URLSearchParams({ ...query, page: String(n) })}`;
  const totalPages = result ? Math.max(1, Math.ceil(result.total / result.pageSize)) : 1;
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Inventory Management" title="Buchungsjournal" description="Alle Belege des Stock Movement Ledgers. Einträge sind unveränderlich; Korrekturen erfolgen per Storno (Gegenbuchung)." />
      <InventoryTabs current="/inventory/journal" />
      <form method="get" className="flex flex-wrap gap-2" aria-label="Journal filtern">
        <NativeSelect name="type" defaultValue={sp.type ?? ""} aria-label="Buchungsart" className="w-64">
          <option value="">Alle Buchungsarten</option>
          {POSTING_TYPES.map((t) => <option key={t} value={t}>{POSTING_TYPE_LABELS[t]}</option>)}
        </NativeSelect>
        <Button type="submit">Filtern</Button>
      </form>
      {error && <Alert variant="danger">{error}</Alert>}
      {result && (
        <div className="rounded-lg border bg-card">
          {result.items.length === 0 ? (
            <EmptyState title="Keine Buchungen" />
          ) : (
            <Table>
              <THead><tr><TH>Zeitpunkt</TH><TH>Art</TH><TH>Artikel</TH><TH>Lagerplatz</TH><TH>Bestandsart</TH><TH className="text-right">Menge</TH><TH>Grund</TH><TH>Von</TH><TH /></tr></THead>
              <TBody>
                {result.items.flatMap((p) =>
                  p.lines.map((l, idx) => (
                    <TR key={`${p.id}-${l.lineNo}`} className={idx > 0 ? "border-t-0" : undefined}>
                      <TD className="whitespace-nowrap">{idx === 0 ? formatDateTime(p.postedAt) : ""}</TD>
                      <TD>
                        {idx === 0 && (
                          <>
                            {POSTING_TYPE_LABELS[p.type]}
                            {p.reversedById && <Badge variant="outline" className="ml-1.5">storniert</Badge>}
                            {p.warnings.length > 0 && <Badge variant="warning" className="ml-1.5" title={p.warnings.map((w) => w.message).join("\n")}>Warnung</Badge>}
                          </>
                        )}
                      </TD>
                      <TD><Link className="hover:underline" href={`/inventory/${l.productId}`}><span className="font-mono text-xs">{l.articleNumber}</span> {l.productName}</Link></TD>
                      <TD>{l.locationCode}</TD>
                      <TD className="text-muted-foreground">{BUCKET_LABELS[l.bucket]}</TD>
                      <TD className="text-right"><Qty value={l.quantity} unit={l.unit} signed /></TD>
                      <TD className="max-w-56 truncate">{idx === 0 ? p.reason ?? "–" : ""}</TD>
                      <TD className="whitespace-nowrap">{idx === 0 ? p.createdByName : ""}</TD>
                      <TD>{idx === 0 && canReverse && p.reversible && <ReverseButton postingId={p.id} label={`${POSTING_TYPE_LABELS[p.type]} vom ${formatDateTime(p.postedAt)}`} />}</TD>
                    </TR>
                  )),
                )}
              </TBody>
            </Table>
          )}
          <nav className="flex items-center justify-between gap-2 border-t px-3 py-2 text-sm" aria-label="Seitennavigation">
            <span className="text-muted-foreground">{result.total.toLocaleString("de-DE")} Belege · Seite {result.page} von {totalPages}</span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" asChild>{result.page > 1 ? <Link href={page(result.page - 1)}>Zurück</Link> : <span aria-disabled className="opacity-50">Zurück</span>}</Button>
              <Button variant="outline" size="sm" asChild>{result.page < totalPages ? <Link href={page(result.page + 1)}>Weiter</Link> : <span aria-disabled className="opacity-50">Weiter</span>}</Button>
            </div>
          </nav>
        </div>
      )}
    </div>
  );
}
