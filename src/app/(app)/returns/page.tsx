import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { CustomerReturnCreateForm } from "@/components/returns/forms";
import { ReturnsTabs } from "@/components/returns/nav";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn, formatDateTime } from "@/lib/utils";
import { fmtEuro } from "@/modules/inventory/labels";
import { listCustomerReturns } from "@/modules/returns/customer";
import { CUSTOMER_RETURN_STATUS_LABELS, CUSTOMER_RETURN_STATUSES, RETURN_STATUS_VARIANT } from "@/modules/returns/labels";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Kundenretouren" };

export default async function CustomerReturnsPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "return.read")) return <Forbidden />;
  const sp = await searchParams;
  const status = CUSTOMER_RETURN_STATUSES.find((s) => s === sp.status) ?? null;
  const canCreate = hasPermission(ctx, "return.customer");
  const { items, counts } = await listCustomerReturns(ctx, { status: status ?? undefined, q: sp.q });
  const all = Object.values(counts).reduce((s, n) => s + n, 0);
  const filters: [string | null, string, number][] = [[null, "Alle", all], ...CUSTOMER_RETURN_STATUSES.map((s) => [s, CUSTOMER_RETURN_STATUS_LABELS[s], counts[s] ?? 0] as [string, string, number])];
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Returns Management" title="Retouren" description="Kundenretouren an der Infotheke annehmen und je Zustand einbuchen; Ware an Lieferanten zurücksenden und Gutschriften überwachen." />
      <ReturnsTabs current="/returns" />
      <div className={canCreate ? "grid gap-5 lg:grid-cols-[1fr_24rem]" : ""}>
        <Card>
          <CardHeader className="flex-row flex-wrap items-center gap-3">
            <CardTitle>Kundenretouren</CardTitle>
            <form className="ml-auto" action="/returns">
              {status && <input type="hidden" name="status" value={status} />}
              <Input name="q" defaultValue={sp.q ?? ""} placeholder="Nummer, Kunde, Auftrag oder Artikel" aria-label="Kundenretouren suchen" className="h-8 w-64" />
            </form>
            <nav className="flex w-full flex-wrap gap-1 text-sm" aria-label="Status">
              {filters.map(([key, label, n]) => (
                <Link key={label} href={key ? `/returns?status=${key}` : "/returns"} aria-current={status === key ? "page" : undefined} className={cn("rounded-full border px-3 py-0.5", status === key ? "border-accent bg-accent-soft" : "hover:bg-muted")}>
                  {label} <span className="text-xs text-muted-foreground">{n}</span>
                </Link>
              ))}
            </nav>
          </CardHeader>
          {items.length === 0 ? (
            <EmptyState title="Keine Kundenretouren" description={canCreate ? "Lege rechts eine Retoure an oder erfasse sie im Kundenauftrag." : undefined} />
          ) : (
            <Table>
              <THead><tr><TH>Nummer</TH><TH>Kunde</TH><TH>Auftrag</TH><TH className="text-right">Positionen</TH><TH className="text-right">Erstattung</TH><TH>Status</TH></tr></THead>
              <TBody>
                {items.map((r) => (
                  <TR key={r.id}>
                    <TD>
                      <Link className="font-mono text-xs hover:underline" href={`/returns/customer/${r.id}`}>{r.number}</Link>
                      <div className="text-xs text-muted-foreground">{formatDateTime(r.createdAt)} · {r.createdByName}</div>
                    </TD>
                    <TD>{r.customerLabel}</TD>
                    <TD className="font-mono text-xs">{r.orderNumber ?? "–"}</TD>
                    <TD className="text-right tabular-nums">{r.lines}</TD>
                    <TD className="text-right tabular-nums">{fmtEuro(r.total)}</TD>
                    <TD><Badge variant={RETURN_STATUS_VARIANT[r.status]}>{CUSTOMER_RETURN_STATUS_LABELS[r.status]}</Badge></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
        {canCreate && (
          <Card className="h-fit">
            <CardHeader><CardTitle>Neue Kundenretoure</CardTitle></CardHeader>
            <CardContent><CustomerReturnCreateForm canPickCustomer={hasPermission(ctx, "customer.read")} /></CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
