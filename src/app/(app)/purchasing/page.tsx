import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { OrderCreateForm } from "@/components/purchasing/order-forms";
import { PurchasingTabs } from "@/components/purchasing/nav";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn, formatDateTime } from "@/lib/utils";
import { fmtEuro } from "@/modules/inventory/labels";
import { loadInventorySettings, loadLocationOptions } from "@/modules/inventory/settings";
import { ORDER_FILTERS, ORDER_SOURCE_LABELS, ORDER_STATUS_LABELS, ORDER_STATUS_VARIANT } from "@/modules/purchasing/labels";
import { listOrders } from "@/modules/purchasing/orders";
import { supplierOptions } from "@/modules/purchasing/suppliers";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Bestellungen" };

const fmtDate = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("de-DE") : "–");

export default async function PurchasingPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "purchase.read")) return <Forbidden />;
  const sp = await searchParams;
  const status = ORDER_FILTERS.find((f) => f.key === sp.status)?.key ?? "OPEN";
  const canOrder = hasPermission(ctx, "purchase.order");
  const [{ items, counts }, suppliers, locations, invSettings] = await Promise.all([
    listOrders(ctx, { status, q: sp.q }),
    canOrder ? supplierOptions(ctx.organizationId) : Promise.resolve([]),
    canOrder ? loadLocationOptions(ctx.organizationId) : Promise.resolve([]),
    loadInventorySettings(ctx.organizationId),
  ]);
  const kpis: [string, number, string, boolean][] = [
    ["Zur Freigabe", counts.PENDING_APPROVAL ?? 0, "PENDING_APPROVAL", (counts.PENDING_APPROVAL ?? 0) > 0 && hasPermission(ctx, "purchase.approve")],
    ["Zu übermitteln", counts.TO_SEND ?? 0, "TO_SEND", (counts.TO_SEND ?? 0) > 0],
    ["In Lieferung", counts.IN_DELIVERY ?? 0, "IN_DELIVERY", false],
    ["Überfällig", counts.OVERDUE ?? 0, "OVERDUE", (counts.OVERDUE ?? 0) > 0],
  ];
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Procurement" title="Einkauf und Bestellungen" description="Bestellungen anlegen, freigeben, an Lieferanten übermitteln und den Wareneingang gegen die Bestellung verfolgen." />
      <PurchasingTabs current="/purchasing" />
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {kpis.map(([label, n, key, highlight]) => (
          <li key={key}>
            <Link href={`/purchasing?status=${key}`} className={cn("block rounded-lg border bg-card p-3 hover:bg-muted", highlight && "border-warning")}>
              <span className="block text-xs text-muted-foreground">{label}</span>
              <span className="block text-2xl font-semibold tabular-nums">{n}</span>
            </Link>
          </li>
        ))}
      </ul>
      <div className={canOrder ? "grid gap-5 lg:grid-cols-[1fr_22rem]" : ""}>
        <Card>
          <CardHeader className="flex-row flex-wrap items-center gap-3">
            <CardTitle>Bestellungen</CardTitle>
            <nav className="ml-auto flex flex-wrap gap-1 text-sm" aria-label="Status">
              {ORDER_FILTERS.map((f) => (
                <Link key={f.key} href={`/purchasing?status=${f.key}`} aria-current={status === f.key ? "page" : undefined} className={cn("rounded-full border px-3 py-0.5", status === f.key ? "border-accent bg-accent-soft" : "hover:bg-muted")}>
                  {f.label} <span className="text-xs text-muted-foreground">{counts[f.key] ?? 0}</span>
                </Link>
              ))}
            </nav>
          </CardHeader>
          {items.length === 0 ? (
            <EmptyState title="Keine Bestellungen" description={canOrder ? "Lege rechts eine Bestellung an oder übernimm den Bestellvorschlag." : undefined} />
          ) : (
            <Table>
              <THead><tr><TH>Nummer</TH><TH>Lieferant</TH><TH className="text-right">Positionen</TH><TH className="text-right">Wert netto</TH><TH>Liefertermin</TH><TH>Status</TH></tr></THead>
              <TBody>
                {items.map((o) => (
                  <TR key={o.id}>
                    <TD>
                      <Link className="font-mono text-xs hover:underline" href={`/purchasing/${o.id}`}>{o.number}</Link>
                      <div className="text-xs text-muted-foreground">{formatDateTime(o.createdAt)} · {o.createdByName} · {ORDER_SOURCE_LABELS[o.source]}</div>
                    </TD>
                    <TD>{o.supplierLabel}</TD>
                    <TD className="text-right tabular-nums">{o.lines}</TD>
                    <TD className="text-right tabular-nums">{fmtEuro(o.value)}{o.openValue !== o.value && o.openValue !== "0.00" && <div className="text-xs text-muted-foreground">offen {fmtEuro(o.openValue)}</div>}</TD>
                    <TD>{fmtDate(o.dueDate)}{o.overdue && <Badge variant="danger" className="ml-1.5">überfällig</Badge>}</TD>
                    <TD><Badge variant={ORDER_STATUS_VARIANT[o.status]}>{ORDER_STATUS_LABELS[o.status]}</Badge></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
        {canOrder && (
          <Card className="h-fit">
            <CardHeader><CardTitle>Neue Bestellung</CardTitle></CardHeader>
            <CardContent>
              <OrderCreateForm suppliers={suppliers} locations={locations.map((l) => ({ id: l.id, label: l.label }))} defaultLocationId={invSettings.defaultReceivingLocationId} />
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
