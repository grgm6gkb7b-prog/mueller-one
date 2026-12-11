import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { SupplierReturnCreateForm } from "@/components/returns/forms";
import { ReturnsTabs } from "@/components/returns/nav";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn, formatDateTime } from "@/lib/utils";
import { fmtEuro } from "@/modules/inventory/labels";
import { RETURN_STATUS_VARIANT, SUPPLIER_RETURN_STATUS_LABELS, SUPPLIER_RETURN_STATUSES } from "@/modules/returns/labels";
import { listSupplierReturns, supplierReturnFormOptions } from "@/modules/returns/supplier";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Lieferantenretouren" };

export default async function SupplierReturnsPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; receiptId?: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "return.read")) return <Forbidden />;
  const sp = await searchParams;
  const status = SUPPLIER_RETURN_STATUSES.find((s) => s === sp.status) ?? null;
  const canCreate = hasPermission(ctx, "return.supplier");
  const [{ items, counts, openCredit }, options] = await Promise.all([listSupplierReturns(ctx, { status: status ?? undefined, q: sp.q }), canCreate ? supplierReturnFormOptions(ctx) : Promise.resolve(null)]);
  const all = Object.values(counts).reduce((s, n) => s + n, 0);
  const filters: [string | null, string, number][] = [[null, "Alle", all], ...SUPPLIER_RETURN_STATUSES.map((s) => [s, SUPPLIER_RETURN_STATUS_LABELS[s], counts[s] ?? 0] as [string, string, number])];
  const overdue = items.filter((i) => i.creditOverdue).length;
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Returns Management" title="Retouren" description="Kundenretouren an der Infotheke annehmen und je Zustand einbuchen; Ware an Lieferanten zurücksenden und Gutschriften überwachen." />
      <ReturnsTabs current="/returns/supplier" />
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <li className="rounded-lg border bg-card p-3"><span className="block text-xs text-muted-foreground">Offene Gutschriften (netto)</span><span className="block text-2xl font-semibold tabular-nums">{fmtEuro(openCredit)}</span></li>
        <li><Link href="/returns/supplier?status=SHIPPED" className={cn("block rounded-lg border bg-card p-3 hover:bg-muted", overdue > 0 && "border-warning")}><span className="block text-xs text-muted-foreground">Versendet, Gutschrift offen</span><span className="block text-2xl font-semibold tabular-nums">{counts.SHIPPED ?? 0}</span></Link></li>
        <li><Link href="/returns/supplier?status=DRAFT" className="block rounded-lg border bg-card p-3 hover:bg-muted"><span className="block text-xs text-muted-foreground">In Erfassung</span><span className="block text-2xl font-semibold tabular-nums">{counts.DRAFT ?? 0}</span></Link></li>
      </ul>
      <div className={canCreate ? "grid gap-5 lg:grid-cols-[1fr_24rem]" : ""}>
        <Card>
          <CardHeader className="flex-row flex-wrap items-center gap-3">
            <CardTitle>Lieferantenretouren</CardTitle>
            <form className="ml-auto" action="/returns/supplier">
              {status && <input type="hidden" name="status" value={status} />}
              <Input name="q" defaultValue={sp.q ?? ""} placeholder="Nummer, RMA, Lieferant oder Artikel" aria-label="Lieferantenretouren suchen" className="h-8 w-64" />
            </form>
            <nav className="flex w-full flex-wrap gap-1 text-sm" aria-label="Status">
              {filters.map(([key, label, n]) => (
                <Link key={label} href={key ? `/returns/supplier?status=${key}` : "/returns/supplier"} aria-current={status === key ? "page" : undefined} className={cn("rounded-full border px-3 py-0.5", status === key ? "border-accent bg-accent-soft" : "hover:bg-muted")}>
                  {label} <span className="text-xs text-muted-foreground">{n}</span>
                </Link>
              ))}
            </nav>
          </CardHeader>
          {items.length === 0 ? (
            <EmptyState title="Keine Lieferantenretouren" description={canCreate ? "Lege rechts eine Rücksendung an." : undefined} />
          ) : (
            <Table>
              <THead><tr><TH>Nummer</TH><TH>Lieferant</TH><TH>Wareneingang / RMA</TH><TH className="text-right">Erwartet</TH><TH className="text-right">Gutgeschrieben</TH><TH>Status</TH></tr></THead>
              <TBody>
                {items.map((r) => (
                  <TR key={r.id}>
                    <TD>
                      <Link className="font-mono text-xs hover:underline" href={`/returns/supplier/${r.id}`}>{r.number}</Link>
                      <div className="text-xs text-muted-foreground">{formatDateTime(r.createdAt)}</div>
                    </TD>
                    <TD>{r.supplierLabel}</TD>
                    <TD className="text-xs">{r.receiptNumber ?? "–"}{r.rmaNumber && <div className="text-muted-foreground">RMA {r.rmaNumber}</div>}</TD>
                    <TD className="text-right tabular-nums">{fmtEuro(r.expectedCredit)}</TD>
                    <TD className="text-right tabular-nums">{r.creditedAmount ? fmtEuro(r.creditedAmount) : "–"}</TD>
                    <TD>
                      <Badge variant={RETURN_STATUS_VARIANT[r.status]}>{SUPPLIER_RETURN_STATUS_LABELS[r.status]}</Badge>
                      {r.creditOverdue && <div className="pt-0.5"><Badge variant="danger">über 30 Tage ohne Gutschrift</Badge></div>}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
        {options && (
          <Card className="h-fit">
            <CardHeader><CardTitle>Neue Rücksendung</CardTitle></CardHeader>
            <CardContent><SupplierReturnCreateForm suppliers={options.suppliers} receipts={options.receipts} initialReceiptId={sp.receiptId ?? null} /></CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
