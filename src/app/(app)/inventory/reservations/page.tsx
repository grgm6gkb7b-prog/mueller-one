import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { ReservationActions, ReservationForm } from "@/components/inventory/actions";
import { InventoryTabs, Qty } from "@/components/inventory/nav";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn, formatDateTime } from "@/lib/utils";
import { RESERVATION_STATUS_LABELS } from "@/modules/inventory/labels";
import { listReservations } from "@/modules/inventory/reservations";
import { loadLocationOptions } from "@/modules/inventory/settings";
import { hasPermission } from "@/server/authz/guard";
import { db } from "@/server/db";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Reservierungen" };

export default async function ReservationsPage({ searchParams }: { searchParams: Promise<{ status?: string; product?: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "inventory.read")) return <Forbidden />;
  const sp = await searchParams;
  const status = sp.status === "CLOSED" ? "CLOSED" : "ACTIVE";
  const canReserve = hasPermission(ctx, "inventory.reserve");
  const [rows, locations] = await Promise.all([listReservations(ctx, { status }), loadLocationOptions(ctx.organizationId)]);
  const product = sp.product && /^[0-9a-f-]{36}$/i.test(sp.product) ? await db.product.findFirst({ where: { id: sp.product, organizationId: ctx.organizationId }, select: { id: true, articleNumber: true, name: true } }) : null;
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Inventory Management" title="Reservierungen" description="Reservierte Ware ist nicht mehr frei verfügbar, bleibt aber im Buchbestand. Kundenaufträge mit automatischer Reservierung folgen in Phase 5." />
      <InventoryTabs current="/inventory/reservations" />
      <div className="grid gap-5 lg:grid-cols-[1fr_24rem]">
        <Card>
          <CardHeader className="flex-row items-center gap-3">
            <CardTitle>{status === "ACTIVE" ? "Aktive Reservierungen" : "Abgeschlossene Reservierungen"}</CardTitle>
            <nav className="ml-auto flex gap-1 text-sm" aria-label="Status">
              {(["ACTIVE", "CLOSED"] as const).map((s) => (
                <Link key={s} href={s === "ACTIVE" ? "/inventory/reservations" : "/inventory/reservations?status=CLOSED"} aria-current={status === s ? "page" : undefined} className={cn("rounded-full border px-3 py-0.5", status === s ? "border-accent bg-accent-soft" : "hover:bg-muted")}>
                  {s === "ACTIVE" ? "Aktiv" : "Abgeschlossen"}
                </Link>
              ))}
            </nav>
          </CardHeader>
          {rows.length === 0 ? (
            <EmptyState title="Keine Reservierungen" />
          ) : (
            <Table>
              <THead><tr><TH>Artikel</TH><TH>Für</TH><TH>Lagerplatz</TH><TH className="text-right">Menge</TH><TH>Bis</TH><TH>Status</TH><TH /></tr></THead>
              <TBody>
                {rows.map((r) => (
                  <TR key={r.id}>
                    <TD><Link className="hover:underline" href={`/inventory/${r.productId}`}><span className="font-mono text-xs">{r.articleNumber}</span> {r.productName}</Link></TD>
                    <TD>{r.customerOrder ? <Link className="hover:underline" href={`/orders/${r.customerOrder.id}`}>{r.reference}</Link> : r.reference}<div className="text-xs text-muted-foreground">{formatDateTime(r.createdAt)} · {r.createdByName}</div></TD>
                    <TD>{r.locationCode}</TD>
                    <TD className="text-right"><Qty value={r.quantity} unit={r.unit} /></TD>
                    <TD>{r.expiresAt ? formatDateTime(r.expiresAt) : "–"}{r.expired && <Badge variant="warning" className="ml-1.5">abgelaufen</Badge>}</TD>
                    <TD><Badge variant={r.status === "ACTIVE" ? "accent" : "outline"}>{RESERVATION_STATUS_LABELS[r.status]}</Badge>{r.closedByName && <div className="text-xs text-muted-foreground">{r.closedByName}</div>}</TD>
                    <TD>{canReserve && r.status === "ACTIVE" && (r.customerOrder ? <span className="text-xs text-muted-foreground">über den Auftrag</span> : <ReservationActions id={r.id} />)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
        {canReserve && (
          <Card>
            <CardHeader><CardTitle>Ware reservieren</CardTitle></CardHeader>
            <CardContent><ReservationForm locations={locations.map((l) => ({ id: l.id, label: l.label }))} initialProduct={product} /></CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
