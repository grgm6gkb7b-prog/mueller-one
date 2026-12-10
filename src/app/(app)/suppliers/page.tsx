import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { PurchasingTabs } from "@/components/purchasing/nav";
import { SupplierCreateForm } from "@/components/purchasing/supplier-forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { fmtEuro } from "@/modules/inventory/labels";
import { listSuppliers } from "@/modules/purchasing/suppliers";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Lieferanten" };

const FILTERS = [
  { key: "ACTIVE", label: "Aktiv" },
  { key: "INACTIVE", label: "Deaktiviert" },
  { key: "ALL", label: "Alle" },
] as const;

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "supplier.read")) return <Forbidden />;
  const sp = await searchParams;
  const status = FILTERS.find((f) => f.key === sp.status)?.key ?? "ACTIVE";
  const canManage = hasPermission(ctx, "supplier.manage");
  const suppliers = await listSuppliers(ctx, { status, q: sp.q });
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Supplier Center" title="Lieferanten" description="Lieferantenstamm mit Kontakt, Bestellkonditionen und Lieferzeiten. Lieferanten werden nicht gelöscht, sondern deaktiviert." />
      {hasPermission(ctx, "purchase.read") && <PurchasingTabs current="/suppliers" />}
      <div className={canManage ? "grid gap-5 xl:grid-cols-[1fr_30rem]" : ""}>
        <Card>
          <CardHeader className="flex-row flex-wrap items-center gap-3">
            <CardTitle>Lieferantenstamm</CardTitle>
            <form className="ml-auto flex gap-2" action="/suppliers">
              <input type="hidden" name="status" value={status} />
              <Input name="q" defaultValue={sp.q ?? ""} placeholder="Name, Nummer oder Ort" aria-label="Lieferanten suchen" className="h-8 w-56" />
            </form>
            <nav className="flex gap-1 text-sm" aria-label="Status">
              {FILTERS.map((f) => (
                <Link key={f.key} href={`/suppliers?status=${f.key}`} aria-current={status === f.key ? "page" : undefined} className={cn("rounded-full border px-3 py-0.5", status === f.key ? "border-accent bg-accent-soft" : "hover:bg-muted")}>{f.label}</Link>
              ))}
            </nav>
          </CardHeader>
          {suppliers.length === 0 ? (
            <EmptyState title="Keine Lieferanten gefunden" />
          ) : (
            <Table>
              <THead><tr><TH>Lieferant</TH><TH>Ort</TH><TH className="text-right">Artikel</TH><TH className="text-right">Offene Bestellungen</TH><TH className="text-right">Lieferzeit</TH><TH className="text-right">Mindestbestellwert</TH></tr></THead>
              <TBody>
                {suppliers.map((s) => (
                  <TR key={s.id}>
                    <TD>
                      <Link className="hover:underline" href={`/suppliers/${s.id}`}><span className="font-mono text-xs">{s.supplierNumber}</span> {s.name}</Link>
                      {!s.isActive && <Badge className="ml-1.5">deaktiviert</Badge>}
                    </TD>
                    <TD>{s.city ?? "–"}</TD>
                    <TD className="text-right tabular-nums">{s.articleCount}</TD>
                    <TD className="text-right tabular-nums">{s.openOrders}</TD>
                    <TD className="text-right tabular-nums">{s.leadTimeDays !== null ? `${s.leadTimeDays} Tg.` : "–"}</TD>
                    <TD className="text-right tabular-nums">{s.minOrderValue ? fmtEuro(s.minOrderValue) : "–"}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
        {canManage && (
          <Card className="h-fit">
            <CardHeader><CardTitle>Neuer Lieferant</CardTitle></CardHeader>
            <CardContent><SupplierCreateForm /></CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
