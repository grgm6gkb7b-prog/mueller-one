import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { PosTabs } from "@/components/pos/nav";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";
import { fmtEuro } from "@/modules/inventory/labels";
import { POS_RECEIPT_KIND_LABELS, POS_RECEIPT_STATUS_LABELS, POS_RECEIPT_STATUS_VARIANT, TSE_STATUS_LABELS } from "@/modules/pos/labels";
import { listReceipts } from "@/modules/pos/service";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Bonjournal" };

export default async function ReceiptsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "pos.read")) return <Forbidden />;
  const sp = await searchParams;
  const items = await listReceipts(ctx, { q: sp.q, limit: 200 });
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Kasse" title="Bonjournal" description="Alle Kassenbelege mit TSE-Status, auch abgebrochene Bons. Belege werden nie gelöscht oder geändert." />
      <PosTabs current="/pos/receipts" />
      <Card>
        <CardHeader className="flex-row flex-wrap items-center gap-3">
          <CardTitle>Belege</CardTitle>
          <form className="ml-auto" action="/pos/receipts">
            <Input name="q" defaultValue={sp.q ?? ""} placeholder="Bonnummer oder Kunde" aria-label="Bons suchen" className="h-8 w-64" />
          </form>
        </CardHeader>
        {items.length === 0 ? (
          <EmptyState title="Keine Bons gefunden" />
        ) : (
          <Table>
            <THead><tr><TH>Bon</TH><TH>Zeit</TH><TH>Art</TH><TH>Kunde</TH><TH>Zahlart</TH><TH className="text-right">Betrag</TH><TH>Status</TH><TH>TSE</TH></tr></THead>
            <TBody>
              {items.map((r) => (
                <TR key={r.id}>
                  <TD><Link className="font-mono hover:underline" href={`/pos/receipts/${r.id}`}>{r.number}</Link><div className="text-xs text-muted-foreground">{r.createdByName}</div></TD>
                  <TD className="text-xs">{formatDateTime(r.completedAt ?? r.createdAt)}</TD>
                  <TD className="text-xs">{POS_RECEIPT_KIND_LABELS[r.kind]}</TD>
                  <TD className="text-xs">{r.customerName ?? "–"}</TD>
                  <TD className="text-xs">{r.payments || "–"}</TD>
                  <TD className="text-right tabular-nums">{fmtEuro(r.total)}</TD>
                  <TD><Badge variant={POS_RECEIPT_STATUS_VARIANT[r.status]}>{POS_RECEIPT_STATUS_LABELS[r.status]}</Badge></TD>
                  <TD className="text-xs">{r.tseStatus === "FAILED" ? <Badge variant="danger">{TSE_STATUS_LABELS.FAILED}</Badge> : TSE_STATUS_LABELS[r.tseStatus]}{r.tseMode === "SIMULATION" && <div className="text-muted-foreground">Simulation</div>}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
