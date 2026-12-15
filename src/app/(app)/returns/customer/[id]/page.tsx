import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { CustomerReturnItemForm, RemoveItemButton, ReturnCancelDialog, ReturnPdfLink, ReturnPostDialog } from "@/components/returns/forms";
import { ReturnsTabs } from "@/components/returns/nav";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";
import { fmtEuro } from "@/modules/inventory/labels";
import { getCustomerReturn } from "@/modules/returns/customer";
import { CUSTOMER_RETURN_STATUS_LABELS, RETURN_ACTION_LABELS, RETURN_CONDITION_LABELS, RETURN_REASON_LABELS, RETURN_STATUS_VARIANT } from "@/modules/returns/labels";
import { hasPermission } from "@/server/authz/guard";
import { NotFoundError } from "@/server/errors";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Kundenretoure" };

const qty = (v: string) => Number(v).toLocaleString("de-DE", { maximumFractionDigits: 3 });

export default async function CustomerReturnPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "return.read")) return <Forbidden />;
  const { id } = await params;
  const r = await getCustomerReturn(ctx, id).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const canEdit = hasPermission(ctx, "return.customer") && r.status === "DRAFT";
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href="/returns" className="hover:underline">← Kundenretouren</Link>}
        title={`Kundenretoure ${r.number} · ${r.customerLabel}`}
        description={`Markt ${r.store.code}${r.order ? ` · aus Auftrag ${r.order.number}` : ""} · angelegt ${formatDateTime(r.createdAt)} von ${r.createdByName}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={RETURN_STATUS_VARIANT[r.status]}>{CUSTOMER_RETURN_STATUS_LABELS[r.status]}</Badge>
            {r.items.length > 0 && r.status !== "CANCELLED" && <ReturnPdfLink href={`/api/v1/customer-returns/${r.id}/pdf`} label="Retourenbeleg" />}
          </div>
        }
      />
      <ReturnsTabs current="/returns" />
      {r.status === "POSTED" && <Alert variant="success" title={`Gebucht am ${formatDateTime(r.postedAt!)} von ${r.postedByName}`}>Erstattung {fmtEuro(r.total)} brutto an der Kasse auszahlen: dort unter „Retoure“ die Nummer {r.number} eingeben. Jede Retoure wird nur einmal erstattet.</Alert>}
      {r.status === "CANCELLED" && <Alert variant="warning" title={`Verworfen am ${formatDateTime(r.cancelledAt!)} von ${r.cancelledByName}`}>{r.cancelReason}</Alert>}
      {r.note && <Alert variant="info" title="Hinweis">{r.note}</Alert>}
      {r.order && <p className="text-sm">Kundenauftrag: <Link className="font-mono hover:underline" href={`/orders/${r.order.id}`}>{r.order.number}</Link></p>}
      {canEdit && (
        <div className="flex flex-wrap items-start gap-2">
          {r.items.length > 0 && <ReturnPostDialog url={`/api/v1/customer-returns/${r.id}/post`} label="Retoure buchen" icon="post" description={`Die Ware wird je Zustand eingebucht (einwandfrei frei verfügbar, zu prüfen gesperrt, beschädigt). Erstattung ${fmtEuro(r.total)} brutto. Danach ist die Retoure nicht mehr änderbar.`} />}
          <ReturnCancelDialog url={`/api/v1/customer-returns/${r.id}/cancel`} />
        </div>
      )}
      <div className={canEdit ? "grid gap-5 lg:grid-cols-[minmax(0,1fr)_24rem]" : "space-y-5"}>
        <Card>
          <CardHeader>
            <CardTitle>Positionen ({r.items.length})</CardTitle>
            <CardDescription>Erstattung {fmtEuro(r.total)} brutto</CardDescription>
          </CardHeader>
          {r.items.length === 0 ? (
            <EmptyState title="Noch keine Positionen" description={canEdit ? "Füge rechts die zurückgegebene Ware hinzu." : undefined} />
          ) : (
            <Table>
              <THead><tr><TH>Pos.</TH><TH>Artikel</TH><TH>Grund / Zustand</TH><TH>Lagerplatz</TH><TH className="text-right">Menge</TH><TH className="text-right">Je Einheit</TH><TH className="text-right">Betrag</TH>{canEdit && <TH><span className="sr-only">Aktionen</span></TH>}</tr></THead>
              <TBody>
                {r.items.map((i) => (
                  <TR key={i.id}>
                    <TD className="tabular-nums">{i.lineNo}</TD>
                    <TD><span className="font-mono text-xs">{i.articleNumber}</span> {i.name}{i.orderLineNo && <div className="text-xs text-muted-foreground">Auftragsposition {i.orderLineNo}</div>}{i.note && <div className="text-xs text-muted-foreground">{i.note}</div>}</TD>
                    <TD className="text-xs">{RETURN_REASON_LABELS[i.reason]}<div className="text-muted-foreground">{RETURN_CONDITION_LABELS[i.condition]}</div></TD>
                    <TD className="font-mono text-xs">{i.locationCode}</TD>
                    <TD className="text-right tabular-nums">{qty(i.quantity)} {i.unit}</TD>
                    <TD className="text-right tabular-nums">{fmtEuro(i.unitPrice)}</TD>
                    <TD className="text-right tabular-nums">{fmtEuro(i.value)}</TD>
                    {canEdit && <TD className="text-right"><RemoveItemButton url={`/api/v1/customer-returns/${r.id}/items/${i.id}`} label={`Position ${i.lineNo} entfernen`} /></TD>}
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
        {canEdit && (
          <Card className="h-fit">
            <CardHeader><CardTitle>Position hinzufügen</CardTitle></CardHeader>
            <CardContent>
              {r.order && r.orderLines.every((l) => Number(l.returnable) <= 0) ? (
                <Alert variant="info">Aus diesem Auftrag ist bereits alles zurückgenommen oder in offenen Retouren erfasst.</Alert>
              ) : (
                <CustomerReturnItemForm returnId={r.id} orderLines={r.orderLines} locations={r.locations} hasOrder={!!r.order} />
              )}
            </CardContent>
          </Card>
        )}
      </div>
      <Card>
        <CardHeader><CardTitle>Verlauf</CardTitle></CardHeader>
        <CardContent>
          <ul className="space-y-1 text-sm">
            {r.history.map((h) => (
              <li key={h.id}><span className="text-muted-foreground">{formatDateTime(h.createdAt)} · {h.userName}</span> · {RETURN_ACTION_LABELS[h.action] ?? h.action}{typeof h.changes.articleNumber === "string" && ` (${h.changes.articleNumber})`}{typeof h.changes.reason === "string" && h.action === "CANCEL" && `: ${h.changes.reason}`}</li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
