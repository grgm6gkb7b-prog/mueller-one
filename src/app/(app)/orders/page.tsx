import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { SalesTabs } from "@/components/sales/nav";
import { SalesOrderCreateForm } from "@/components/sales/order-forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn, formatDateTime } from "@/lib/utils";
import { fmtEuro } from "@/modules/inventory/labels";
import { FULFILLMENT_LABELS, SALES_FILTERS, SALES_STATUS_LABELS, SALES_STATUS_VARIANT } from "@/modules/sales/labels";
import { listSalesOrders } from "@/modules/sales/orders";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Kundenaufträge" };

const fmtDate = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("de-DE") : "–");

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "order.read")) return <Forbidden />;
  const sp = await searchParams;
  const status = SALES_FILTERS.find((f) => f.key === sp.status)?.key ?? "OPEN";
  const canManage = hasPermission(ctx, "order.manage");
  const { items, counts } = await listSalesOrders(ctx, { status, q: sp.q });
  const kpis: [string, number, string, boolean][] = [
    ["Offene Angebote", counts.QUOTE ?? 0, "QUOTE", false],
    ["Ware fehlt", counts.TO_PROCURE ?? 0, "TO_PROCURE", (counts.TO_PROCURE ?? 0) > 0 && hasPermission(ctx, "purchase.order")],
    ["Abholbereit", counts.READY ?? 0, "READY", (counts.READY ?? 0) > 0],
    ["Termin überschritten", counts.OVERDUE ?? 0, "OVERDUE", (counts.OVERDUE ?? 0) > 0],
  ];
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Order Management" title="Angebote und Kundenaufträge" description="Angebote schreiben, Aufträge bestätigen, Ware reservieren oder beim Lieferanten bestellen und bei Abholung oder Lieferung ausgeben." />
      <SalesTabs current="/orders" />
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {kpis.map(([label, n, key, highlight]) => (
          <li key={key}>
            <Link href={`/orders?status=${key}`} className={cn("block rounded-lg border bg-card p-3 hover:bg-muted", highlight && "border-warning")}>
              <span className="block text-xs text-muted-foreground">{label}</span>
              <span className="block text-2xl font-semibold tabular-nums">{n}</span>
            </Link>
          </li>
        ))}
      </ul>
      <div className={canManage ? "grid gap-5 lg:grid-cols-[1fr_24rem]" : ""}>
        <Card>
          <CardHeader className="flex-row flex-wrap items-center gap-3">
            <CardTitle>Belege</CardTitle>
            <form className="ml-auto" action="/orders">
              <input type="hidden" name="status" value={status} />
              <Input name="q" defaultValue={sp.q ?? ""} placeholder="Nummer, Kunde oder Kundenzeichen" aria-label="Aufträge suchen" className="h-8 w-64" />
            </form>
            <nav className="flex w-full flex-wrap gap-1 text-sm" aria-label="Status">
              {SALES_FILTERS.map((f) => (
                <Link key={f.key} href={`/orders?status=${f.key}`} aria-current={status === f.key ? "page" : undefined} className={cn("rounded-full border px-3 py-0.5", status === f.key ? "border-accent bg-accent-soft" : "hover:bg-muted")}>
                  {f.label} <span className="text-xs text-muted-foreground">{counts[f.key] ?? 0}</span>
                </Link>
              ))}
            </nav>
          </CardHeader>
          {items.length === 0 ? (
            <EmptyState title="Keine Belege" description={canManage ? "Lege rechts ein Angebot oder einen Auftrag an." : undefined} />
          ) : (
            <Table>
              <THead><tr><TH>Nummer</TH><TH>Kunde</TH><TH className="text-right">Positionen</TH><TH className="text-right">Summe brutto</TH><TH>Termin</TH><TH>Status</TH></tr></THead>
              <TBody>
                {items.map((o) => (
                  <TR key={o.id}>
                    <TD>
                      <Link className="font-mono text-xs hover:underline" href={`/orders/${o.id}`}>{o.number}</Link>
                      <div className="text-xs text-muted-foreground">{formatDateTime(o.createdAt)} · {o.createdByName}</div>
                    </TD>
                    <TD>{o.customerLabel}{o.customerReference && <div className="text-xs text-muted-foreground">{o.customerReference}</div>}</TD>
                    <TD className="text-right tabular-nums">{o.lines}</TD>
                    <TD className="text-right tabular-nums">{fmtEuro(o.gross)}</TD>
                    <TD>{fmtDate(o.requestedDate)}<div className="text-xs text-muted-foreground">{FULFILLMENT_LABELS[o.fulfillment]}</div>{o.overdue && <Badge variant="danger">überschritten</Badge>}</TD>
                    <TD>
                      <Badge variant={SALES_STATUS_VARIANT[o.status]}>{SALES_STATUS_LABELS[o.status]}</Badge>
                      {o.toProcureLines > 0 && <div className="pt-0.5"><Badge variant="warning">{o.toProcureLines} Pos. fehlt Ware</Badge></div>}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
        {canManage && (
          <Card className="h-fit">
            <CardHeader><CardTitle>Neuer Beleg</CardTitle></CardHeader>
            <CardContent><SalesOrderCreateForm canCreateCustomer={hasPermission(ctx, "customer.manage")} /></CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
