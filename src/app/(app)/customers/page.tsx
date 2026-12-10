import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { CustomerCreateForm } from "@/components/sales/customer-forms";
import { SalesTabs } from "@/components/sales/nav";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { CUSTOMER_TYPE_LABELS } from "@/modules/sales/labels";
import { listCustomers } from "@/modules/sales/customers";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Kunden" };

const FILTERS = [
  { key: "ACTIVE", label: "Aktiv" },
  { key: "INACTIVE", label: "Deaktiviert" },
  { key: "ALL", label: "Alle" },
] as const;

export default async function CustomersPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "customer.read")) return <Forbidden />;
  const sp = await searchParams;
  const status = FILTERS.find((f) => f.key === sp.status)?.key ?? "ACTIVE";
  const canManage = hasPermission(ctx, "customer.manage");
  const customers = await listCustomers(ctx, { status, q: sp.q });
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Customer Center" title="Kunden" description="Privat- und Gewerbekunden für Angebote und Aufträge. Kunden werden nicht gelöscht, sondern deaktiviert." />
      {hasPermission(ctx, "order.read") && <SalesTabs current="/customers" />}
      <div className={canManage ? "grid gap-5 xl:grid-cols-[1fr_30rem]" : ""}>
        <Card>
          <CardHeader className="flex-row flex-wrap items-center gap-3">
            <CardTitle>Kundenstamm</CardTitle>
            <form className="ml-auto flex gap-2" action="/customers">
              <input type="hidden" name="status" value={status} />
              <Input name="q" defaultValue={sp.q ?? ""} placeholder="Name, Nummer, Telefon oder Ort" aria-label="Kunden suchen" className="h-8 w-56" />
            </form>
            <nav className="flex gap-1 text-sm" aria-label="Status">
              {FILTERS.map((f) => (
                <Link key={f.key} href={`/customers?status=${f.key}`} aria-current={status === f.key ? "page" : undefined} className={cn("rounded-full border px-3 py-0.5", status === f.key ? "border-accent bg-accent-soft" : "hover:bg-muted")}>{f.label}</Link>
              ))}
            </nav>
          </CardHeader>
          {customers.length === 0 ? (
            <EmptyState title="Keine Kunden gefunden" />
          ) : (
            <Table>
              <THead><tr><TH>Kunde</TH><TH>Art</TH><TH>Kontakt</TH><TH>Ort</TH><TH className="text-right">Offene Aufträge</TH></tr></THead>
              <TBody>
                {customers.map((c) => (
                  <TR key={c.id}>
                    <TD>
                      <Link className="hover:underline" href={`/customers/${c.id}`}><span className="font-mono text-xs">{c.customerNumber}</span> {c.name}</Link>
                      {!c.isActive && <Badge className="ml-1.5">deaktiviert</Badge>}
                      {c.contactPerson && <div className="text-xs text-muted-foreground">{c.contactPerson}</div>}
                    </TD>
                    <TD>{CUSTOMER_TYPE_LABELS[c.type]}</TD>
                    <TD className="text-sm">{c.phone ?? c.email ?? "–"}</TD>
                    <TD>{c.city ?? "–"}</TD>
                    <TD className="text-right tabular-nums">{c.openOrders}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
        {canManage && (
          <Card className="h-fit">
            <CardHeader><CardTitle>Neuer Kunde</CardTitle></CardHeader>
            <CardContent><CustomerCreateForm /></CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
