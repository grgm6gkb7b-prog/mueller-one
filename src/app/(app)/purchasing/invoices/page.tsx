import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { InvoiceCreateDialog } from "@/components/purchasing/invoice-forms";
import { PurchasingTabs } from "@/components/purchasing/nav";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { fmtEuro } from "@/modules/inventory/labels";
import { invoiceableOrders, listInvoices } from "@/modules/purchasing/invoices";
import { INVOICE_FILTERS, INVOICE_STATUS_LABELS, INVOICE_STATUS_VARIANT } from "@/modules/purchasing/labels";
import { berlinDay } from "@/modules/purchasing/orders";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Rechnungsprüfung" };

const fmtDate = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("de-DE") : "–");

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; order?: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "purchase.read")) return <Forbidden />;
  const sp = await searchParams;
  const status = INVOICE_FILTERS.find((f) => f.key === sp.status)?.key ?? "OPEN";
  const canCapture = hasPermission(ctx, "purchase.order");
  const [{ items, counts }, orders] = await Promise.all([listInvoices(ctx, { status, q: sp.q }), canCapture ? invoiceableOrders(ctx) : Promise.resolve([])]);
  const defaultOrderId = sp.order && orders.some((o) => o.id === sp.order) ? sp.order : null;
  const kpis: [string, number, string, boolean][] = [
    ["In Erfassung", counts.DRAFT ?? 0, "DRAFT", false],
    ["Abweichung, zur Freigabe", counts.PENDING_APPROVAL ?? 0, "PENDING_APPROVAL", (counts.PENDING_APPROVAL ?? 0) > 0 && hasPermission(ctx, "purchase.approve")],
    ["Beanstandet", counts.DISPUTED ?? 0, "DISPUTED", (counts.DISPUTED ?? 0) > 0],
    ["Zur Zahlung freigegeben", counts.APPROVED ?? 0, "APPROVED", false],
  ];
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Procurement"
        title="Rechnungsprüfung"
        description="Lieferantenrechnungen gegen Bestellung und Wareneingang abgleichen. Ohne Abweichung sind sie sofort zur Zahlung freigegeben, sonst entscheidet eine zweite Person."
        actions={canCapture ? <InvoiceCreateDialog orders={orders} defaultOrderId={defaultOrderId} today={berlinDay(new Date())} /> : undefined}
      />
      <PurchasingTabs current="/purchasing/invoices" />
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {kpis.map(([label, n, key, highlight]) => (
          <li key={key}>
            <Link href={`/purchasing/invoices?status=${key}`} className={cn("block rounded-lg border bg-card p-3 hover:bg-muted", highlight && "border-warning")}>
              <span className="block text-xs text-muted-foreground">{label}</span>
              <span className="block text-2xl font-semibold tabular-nums">{n}</span>
            </Link>
          </li>
        ))}
      </ul>
      <Card>
        <CardHeader className="flex-row flex-wrap items-center gap-3">
          <CardTitle>Rechnungen</CardTitle>
          <nav className="ml-auto flex flex-wrap gap-1 text-sm" aria-label="Status">
            {INVOICE_FILTERS.map((f) => (
              <Link key={f.key} href={`/purchasing/invoices?status=${f.key}`} aria-current={status === f.key ? "page" : undefined} className={cn("rounded-full border px-3 py-0.5", status === f.key ? "border-accent bg-accent-soft" : "hover:bg-muted")}>
                {f.label} <span className="text-xs text-muted-foreground">{counts[f.key] ?? 0}</span>
              </Link>
            ))}
          </nav>
        </CardHeader>
        {items.length === 0 ? (
          <EmptyState title="Keine Rechnungen" description={canCapture ? "Erfasse eine Rechnung zu einer gelieferten Bestellung." : undefined} />
        ) : (
          <Table>
            <THead><tr><TH>Beleg</TH><TH>Lieferant</TH><TH>Bestellung</TH><TH>Datum</TH><TH className="text-right">Betrag brutto</TH><TH>Status</TH></tr></THead>
            <TBody>
              {items.map((r) => (
                <TR key={r.id}>
                  <TD>
                    <Link className="font-mono text-xs hover:underline" href={`/purchasing/invoices/${r.id}`}>{r.number}</Link>
                    <div className="text-xs text-muted-foreground">Rechnung {r.supplierInvoiceNumber}</div>
                  </TD>
                  <TD>{r.supplierLabel}</TD>
                  <TD><Link className="font-mono text-xs hover:underline" href={`/purchasing/${r.orderId}`}>{r.orderNumber}</Link></TD>
                  <TD className="whitespace-nowrap">{fmtDate(r.invoiceDate)}{r.dueDate && <div className="text-xs text-muted-foreground">fällig {fmtDate(r.dueDate)}</div>}</TD>
                  <TD className="whitespace-nowrap text-right tabular-nums">{fmtEuro(r.grossTotal)}</TD>
                  <TD>
                    <Badge variant={INVOICE_STATUS_VARIANT[r.status]}>{INVOICE_STATUS_LABELS[r.status]}</Badge>
                    {r.deviationCount > 0 && <div className="pt-0.5 text-xs text-muted-foreground">{r.deviationCount} Abweichung{r.deviationCount > 1 ? "en" : ""}, {fmtEuro(r.deviationAmount)} mehr</div>}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
