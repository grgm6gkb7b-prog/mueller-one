import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { PutawayDoneButton, ReceiptCreateForm } from "@/components/receiving/receipt-forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn, formatDateTime } from "@/lib/utils";
import { fmtQty, RECEIPT_STATUS_LABELS, RECEIPT_STATUS_VARIANT } from "@/modules/inventory/labels";
import { loadLocationOptions } from "@/modules/inventory/settings";
import { listOpenPutaway, listReceipts } from "@/modules/receiving/service";
import { receivableOrders } from "@/modules/purchasing/orders";
import { hasPermission } from "@/server/authz/guard";
import { db } from "@/server/db";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Wareneingang" };

const FILTERS = [
  { key: "DRAFT", label: "In Erfassung" },
  { key: "POSTED", label: "Gebucht" },
  { key: "CANCELLED", label: "Verworfen / storniert" },
  { key: "ALL", label: "Alle" },
] as const;

export default async function GoodsReceiptsPage({ searchParams }: { searchParams: Promise<{ status?: string; order?: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "receiving.process")) return <Forbidden />;
  const sp = await searchParams;
  const status = FILTERS.find((f) => f.key === sp.status)?.key ?? "DRAFT";
  const [rows, putaway, suppliers, locations, orders] = await Promise.all([
    listReceipts(ctx, { status }),
    listOpenPutaway(ctx),
    db.supplier.findMany({ where: { organizationId: ctx.organizationId, isActive: true }, orderBy: { name: "asc" }, select: { id: true, supplierNumber: true, name: true } }),
    loadLocationOptions(ctx.organizationId),
    receivableOrders(ctx.organizationId),
  ]);
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Goods Receiving"
        title="Wareneingang"
        description="Lieferschein anlegen (mit Bestellbezug werden die bestellten Mengen übernommen), Ware scannen, Abweichungen festhalten und buchen. Preisschilder und Einräumaufgaben entstehen dabei automatisch."
      />
      <div className="grid gap-5 lg:grid-cols-[1fr_24rem]">
        <div className="space-y-5">
          <Card>
            <CardHeader className="flex-row flex-wrap items-center gap-3">
              <CardTitle>Wareneingänge</CardTitle>
              <nav className="ml-auto flex flex-wrap gap-1 text-sm" aria-label="Status">
                {FILTERS.map((f) => (
                  <Link key={f.key} href={`/goods-receipts?status=${f.key}`} aria-current={status === f.key ? "page" : undefined} className={cn("rounded-full border px-3 py-0.5", status === f.key ? "border-accent bg-accent-soft" : "hover:bg-muted")}>
                    {f.label}
                  </Link>
                ))}
              </nav>
            </CardHeader>
            {rows.length === 0 ? (
              <EmptyState title="Keine Wareneingänge" description="Lege rechts einen neuen Wareneingang an." />
            ) : (
              <Table>
                <THead><tr><TH>Nummer</TH><TH>Lieferant</TH><TH>Lieferschein</TH><TH className="text-right">Positionen</TH><TH>Abweichungen</TH><TH>Status</TH></tr></THead>
                <TBody>
                  {rows.map((r) => (
                    <TR key={r.id}>
                      <TD><Link className="font-mono text-xs hover:underline" href={`/goods-receipts/${r.id}`}>{r.number}</Link><div className="text-xs text-muted-foreground">{formatDateTime(r.createdAt)} · {r.createdByName}</div></TD>
                      <TD>{r.supplierLabel}</TD>
                      <TD>{r.deliveryNoteNumber}</TD>
                      <TD className="text-right tabular-nums">{r.lines}</TD>
                      <TD>{r.differences > 0 ? <Badge variant="warning">{r.differences}</Badge> : <span className="text-muted-foreground">keine</span>}{r.openPutaway > 0 && <Badge variant="accent" className="ml-1.5">{r.openPutaway} einräumen</Badge>}</TD>
                      <TD><Badge variant={RECEIPT_STATUS_VARIANT[r.status]}>{RECEIPT_STATUS_LABELS[r.status]}</Badge></TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Card>
          <Card>
            <CardHeader><CardTitle>Offene Einräumaufgaben</CardTitle></CardHeader>
            {putaway.length === 0 ? (
              <EmptyState title="Alles eingeräumt" />
            ) : (
              <Table>
                <THead><tr><TH>Artikel</TH><TH>Lagerplatz</TH><TH className="text-right">Menge</TH><TH>Wareneingang</TH><TH /></tr></THead>
                <TBody>
                  {putaway.map((p) => (
                    <TR key={p.id}>
                      <TD><span className="font-mono text-xs">{p.articleNumber}</span> {p.name}</TD>
                      <TD className="font-medium">{p.locationCode}</TD>
                      <TD className="text-right tabular-nums">{fmtQty(p.quantity)} <span className="text-xs text-muted-foreground">{p.unit}</span></TD>
                      <TD><Link className="font-mono text-xs hover:underline" href={`/goods-receipts/${p.receiptId}`}>{p.receiptNumber}</Link></TD>
                      <TD><PutawayDoneButton taskId={p.id} label={`${p.name} nach ${p.locationCode}`} /></TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Card>
        </div>
        <Card className="h-fit">
          <CardHeader><CardTitle>Neuer Wareneingang</CardTitle></CardHeader>
          <CardContent>
            <ReceiptCreateForm
              suppliers={suppliers.map((s) => ({ id: s.id, label: `${s.supplierNumber} · ${s.name}` }))}
              locations={locations.map((l) => ({ id: l.id, label: l.label }))}
              orders={orders}
              preselectOrderId={sp.order}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
