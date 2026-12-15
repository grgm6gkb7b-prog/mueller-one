import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { CancelReceiptButton, ItemEditor, PostReceiptButton, PrintButton, PutawayDoneButton, ScanPanel } from "@/components/receiving/receipt-forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";
import { DIFFERENCE_KIND_LABELS, fmtQty, qtyText, RECEIPT_STATUS_LABELS, RECEIPT_STATUS_VARIANT } from "@/modules/inventory/labels";
import { loadLocationOptions } from "@/modules/inventory/settings";
import { getReceipt } from "@/modules/receiving/service";
import { hasPermission } from "@/server/authz/guard";
import { NotFoundError } from "@/server/errors";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Wareneingang" };

export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "receiving.process")) return <Forbidden />;
  const { id } = await params;
  let r: Awaited<ReturnType<typeof getReceipt>>;
  try {
    r = await getReceipt(ctx, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const draft = r.status === "DRAFT";
  const canReverse = hasPermission(ctx, "inventory.reverse");
  const locations = draft ? (await loadLocationOptions(ctx.organizationId)).map((l) => ({ id: l.id, label: l.label })) : [];

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href="/goods-receipts" className="hover:underline print:hidden">← Wareneingang</Link>}
        title={`${r.number} · ${r.supplierLabel}`}
        description={`Lieferschein ${r.deliveryNoteNumber}${r.deliveryNoteDate ? ` vom ${new Date(r.deliveryNoteDate).toLocaleDateString("de-DE")}` : ""}${r.purchaseOrderReference && !r.purchaseOrder ? ` · Bestellung ${r.purchaseOrderReference}` : ""} · Ziel ${r.locationLabel}`}
        actions={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <Badge variant={RECEIPT_STATUS_VARIANT[r.status]}>{RECEIPT_STATUS_LABELS[r.status]}</Badge>
            {(draft || (r.status === "POSTED" && canReverse)) && <CancelReceiptButton receiptId={r.id} posted={!draft} />}
            {r.status === "POSTED" && hasPermission(ctx, "return.supplier") && (
              <Link href={`/returns/supplier?receiptId=${r.id}`} className="inline-flex h-9 items-center rounded-md border px-3 text-sm hover:bg-muted">Rücksendung erfassen</Link>
            )}
            {r.status !== "DRAFT" && <PrintButton />}
          </div>
        }
      />
      {r.purchaseOrder && (
        <p className="text-sm print:block">
          Lieferung zur Bestellung{" "}
          {hasPermission(ctx, "purchase.read") ? <Link className="font-mono underline" href={`/purchasing/${r.purchaseOrder.id}`}>{r.purchaseOrder.number}</Link> : <span className="font-mono">{r.purchaseOrder.number}</span>}
          {draft ? " – Sollmengen sind die offenen Bestellmengen. Beim Buchen wird die Lieferung in der Bestellung verbucht." : ""}
        </p>
      )}
      {r.status === "POSTED" && (
        <Alert variant="success" title={`Gebucht am ${formatDateTime(r.postedAt!)} von ${r.postedByName}`}>
          {r.labelJob ? (
            <>Preisschilder: <Link className="underline" href={`/labels/jobs/${r.labelJob.id}`}>{r.labelJob.labelCount} Etikett(en) im Druckauftrag</Link>. </>
          ) : (
            <>Keine neuen Preisschilder nötig. </>
          )}
          {r.postingId && <Link className="underline" href={"/inventory/journal?type=GOODS_RECEIPT"}>Buchung im Journal ansehen</Link>}
        </Alert>
      )}
      {r.status === "CANCELLED" && (
        <Alert variant="warning" title={`${r.postedAt ? "Storniert" : "Verworfen"} am ${formatDateTime(r.cancelledAt!)} von ${r.cancelledByName}`}>{r.cancelReason}</Alert>
      )}

      <div className={draft ? "grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]" : "space-y-5"}>
        <Card>
          <CardHeader><CardTitle>Positionen ({r.totals.lines})</CardTitle></CardHeader>
          {r.items.length === 0 ? (
            <EmptyState title="Noch nichts erfasst" description={r.purchaseOrder ? "Die Bestellung hat keine offenen Positionen mehr. Gescannte Artikel werden als nicht bestellt markiert." : "Scanne den ersten Artikel. Jeder Scan zählt die Menge um 1 hoch."} />
          ) : (
            <Table>
              <THead><tr><TH>Artikel</TH><TH>Lagerplatz</TH><TH className="text-right">{r.purchaseOrder ? "Bestellt (offen)" : "Lieferschein"}</TH><TH className="text-right">Geliefert</TH><TH className="text-right">Beschädigt</TH><TH>Abweichung</TH>{draft && <TH />}</tr></THead>
              <TBody>
                {r.items.map((i) => (
                  <TR key={i.id} className={i.rejected ? "opacity-60" : undefined}>
                    <TD>
                      <span className="font-mono text-xs">{i.articleNumber}</span> {i.name}
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {i.isUnexpected && <Badge variant="warning">{r.purchaseOrder ? "nicht bestellt" : "nicht vom Lieferanten gelistet"}</Badge>}
                        {i.rejected && <Badge variant="danger">zurückgewiesen</Badge>}
                        {i.note && <span className="text-xs text-muted-foreground">{i.note}</span>}
                      </div>
                    </TD>
                    <TD>{i.locationCode}</TD>
                    <TD className="text-right tabular-nums">{qtyText(i.expectedQuantity, i.unit)}</TD>
                    <TD className="text-right tabular-nums">{qtyText(i.receivedQuantity, i.unit)}{i.scanCount > 0 && <div className="text-xs text-muted-foreground">{i.scanCount} Scan(s)</div>}</TD>
                    <TD className="text-right tabular-nums">{Number(i.damagedQuantity) ? qtyText(i.damagedQuantity, i.unit) : "–"}</TD>
                    <TD>{i.deviation.kind ? <Badge variant="warning">{i.deviation.kind === "OVER" ? "+" : "−"}{fmtQty(i.deviation.quantity)} {i.unit}</Badge> : <span className="text-muted-foreground">–</span>}</TD>
                    {draft && <TD><ItemEditor receiptId={r.id} item={i} locations={locations} /></TD>}
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
        {draft && (
          <div className="space-y-5">
            <Card>
              <CardHeader><CardTitle>Scannen</CardTitle></CardHeader>
              <CardContent><ScanPanel receiptId={r.id} /></CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>Buchen</CardTitle></CardHeader>
              <CardContent><PostReceiptButton receiptId={r.id} lines={r.totals.lines} differences={r.totals.differences} /></CardContent>
            </Card>
          </div>
        )}
      </div>

      <div className="grid gap-5 xl:grid-cols-2 print:block print:space-y-5">
      <Card>
        <CardHeader><CardTitle>Differenzprotokoll</CardTitle></CardHeader>
        {r.differences.length === 0 ? (
          <EmptyState title="Keine Abweichungen" />
        ) : (
          <Table>
            <THead><tr><TH>Art</TH><TH>Artikel</TH><TH className="text-right">Menge</TH><TH>Beschreibung</TH></tr></THead>
            <TBody>
              {r.differences.map((d, n) => (
                <TR key={`${d.productId}-${d.kind}-${n}`}>
                  <TD><Badge variant={d.kind === "NO_LABEL" ? "outline" : "warning"}>{DIFFERENCE_KIND_LABELS[d.kind]}</Badge></TD>
                  <TD><span className="font-mono text-xs">{d.articleNumber}</span> {d.name}</TD>
                  <TD className="text-right tabular-nums">{fmtQty(d.quantity)}</TD>
                  <TD>{d.message}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      {r.putaway.length > 0 && (
        <Card className="print:hidden">
          <CardHeader><CardTitle>Einräumen</CardTitle></CardHeader>
          <Table>
            <THead><tr><TH>Artikel</TH><TH>Lagerplatz</TH><TH className="text-right">Menge</TH><TH>Status</TH></tr></THead>
            <TBody>
              {r.putaway.map((p) => (
                <TR key={p.id}>
                  <TD><span className="font-mono text-xs">{p.articleNumber}</span> {p.name}</TD>
                  <TD className="font-medium">{p.locationCode}</TD>
                  <TD className="text-right tabular-nums">{fmtQty(p.quantity)}</TD>
                  <TD>{p.status === "OPEN" ? <PutawayDoneButton taskId={p.id} label={`${p.name} nach ${p.locationCode}`} /> : <span className="text-sm text-muted-foreground">erledigt {p.doneAt && formatDateTime(p.doneAt)} · {p.doneByName}</span>}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
      </div>
      <p className="text-xs text-muted-foreground">Angelegt {formatDateTime(r.createdAt)} von {r.createdByName}</p>
    </div>
  );
}
