import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { RemoveItemButton, ReturnCancelDialog, ReturnPdfLink, ReturnPostDialog, SupplierCreditDialog, SupplierReturnHeaderForm, SupplierReturnItemForm } from "@/components/returns/forms";
import { ReturnsTabs } from "@/components/returns/nav";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";
import { fmtEuro } from "@/modules/inventory/labels";
import { RETURN_ACTION_LABELS, RETURN_REASON_LABELS, RETURN_STATUS_VARIANT, SUPPLIER_BUCKET_LABELS, SUPPLIER_RETURN_STATUS_LABELS } from "@/modules/returns/labels";
import { getSupplierReturn } from "@/modules/returns/supplier";
import { hasPermission } from "@/server/authz/guard";
import { NotFoundError } from "@/server/errors";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Lieferantenretoure" };

const qty = (v: string) => Number(v).toLocaleString("de-DE", { maximumFractionDigits: 3 });

export default async function SupplierReturnPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "return.read")) return <Forbidden />;
  const { id } = await params;
  const r = await getSupplierReturn(ctx, id).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const canManage = hasPermission(ctx, "return.supplier");
  const draft = r.status === "DRAFT";
  const canEdit = canManage && draft;
  const short = r.items.filter((i) => i.available !== null && Number(i.available) < Number(i.quantity));
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href="/returns/supplier" className="hover:underline">← Lieferantenretouren</Link>}
        title={`Rücksendung ${r.number} · ${r.supplier.name}`}
        description={`Lieferant ${r.supplier.supplierNumber}${r.receipt ? ` · aus Wareneingang ${r.receipt.number} (LS ${r.receipt.deliveryNoteNumber})` : ""}${r.rmaNumber ? ` · RMA ${r.rmaNumber}` : ""} · angelegt ${formatDateTime(r.createdAt)} von ${r.createdByName}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={RETURN_STATUS_VARIANT[r.status]}>{SUPPLIER_RETURN_STATUS_LABELS[r.status]}</Badge>
            {r.items.length > 0 && r.status !== "CANCELLED" && <ReturnPdfLink href={`/api/v1/supplier-returns/${r.id}/pdf`} label="Rücksendeschein" />}
          </div>
        }
      />
      <ReturnsTabs current="/returns/supplier" />
      {r.status === "SHIPPED" && <Alert variant="info" title={`Versendet am ${formatDateTime(r.shippedAt!)} von ${r.shippedByName}`}>Erwartete Gutschrift {fmtEuro(r.expectedCredit)} netto. Bitte die Gutschrift erfassen, sobald sie vorliegt.</Alert>}
      {r.status === "CREDITED" && (
        <Alert variant={Number(r.creditDifference) < 0 ? "warning" : "success"} title={`Gutschrift ${r.creditNoteNumber} über ${fmtEuro(r.creditedAmount)} erfasst am ${formatDateTime(r.creditedAt!)}`}>
          Erwartet {fmtEuro(r.expectedCredit)}{Number(r.creditDifference) !== 0 ? `, Abweichung ${fmtEuro(r.creditDifference)}` : ", keine Abweichung"}.
        </Alert>
      )}
      {r.status === "CANCELLED" && <Alert variant="warning" title={`Verworfen am ${formatDateTime(r.cancelledAt!)} von ${r.cancelledByName}`}>{r.cancelReason}</Alert>}
      {r.note && <Alert variant="info" title="Hinweis">{r.note}</Alert>}
      {canEdit && short.length > 0 && <Alert variant="warning" title="Bestand reicht nicht">{short.map((i) => `${i.articleNumber}: ${qty(i.available!)} von ${qty(i.quantity)} ${i.unit} am Platz ${i.locationCode} (${SUPPLIER_BUCKET_LABELS[i.bucket]})`).join(" · ")}</Alert>}
      {canManage && (draft || r.status === "SHIPPED") && (
        <div className="flex flex-wrap items-start gap-2">
          {draft && r.items.length > 0 && <ReturnPostDialog url={`/api/v1/supplier-returns/${r.id}/ship`} label="Versenden und ausbuchen" icon="ship" description={`Die Ware wird aus dem Bestand ausgebucht. Erwartete Gutschrift ${fmtEuro(r.expectedCredit)} netto. Danach sind die Positionen nicht mehr änderbar.`} />}
          {r.status === "SHIPPED" && <SupplierCreditDialog returnId={r.id} expected={r.expectedCredit} />}
          <SupplierReturnHeaderForm returnId={r.id} version={r.version} rmaNumber={r.rmaNumber} note={r.note} />
          {draft && <ReturnCancelDialog url={`/api/v1/supplier-returns/${r.id}/cancel`} />}
        </div>
      )}
      <div className={canEdit ? "grid gap-5 lg:grid-cols-[minmax(0,1fr)_26rem]" : "space-y-5"}>
        <Card>
          <CardHeader>
            <CardTitle>Positionen ({r.items.length})</CardTitle>
            <CardDescription>Erwartete Gutschrift {fmtEuro(r.expectedCredit)} netto</CardDescription>
          </CardHeader>
          {r.items.length === 0 ? (
            <EmptyState title="Noch keine Positionen" description={canEdit ? "Füge rechts die Ware hinzu, die zurückgeht." : undefined} />
          ) : (
            <Table>
              <THead><tr><TH>Pos.</TH><TH>Artikel</TH><TH>Grund</TH><TH>Von</TH><TH className="text-right">Menge</TH><TH className="text-right">EK netto</TH><TH className="text-right">Betrag</TH>{canEdit && <TH><span className="sr-only">Aktionen</span></TH>}</tr></THead>
              <TBody>
                {r.items.map((i) => (
                  <TR key={i.id}>
                    <TD className="tabular-nums">{i.lineNo}</TD>
                    <TD><span className="font-mono text-xs">{i.articleNumber}</span> {i.name}{i.supplierArticleNumber && <div className="text-xs text-muted-foreground">Lief.-Nr. {i.supplierArticleNumber}</div>}{i.note && <div className="text-xs text-muted-foreground">{i.note}</div>}</TD>
                    <TD className="text-xs">{RETURN_REASON_LABELS[i.reason]}</TD>
                    <TD className="text-xs"><span className="font-mono">{i.locationCode}</span><div className="text-muted-foreground">{SUPPLIER_BUCKET_LABELS[i.bucket]}{i.available !== null && `, Bestand ${qty(i.available)}`}</div></TD>
                    <TD className="text-right tabular-nums">{qty(i.quantity)} {i.unit}</TD>
                    <TD className="text-right tabular-nums">{fmtEuro(i.unitPrice)}</TD>
                    <TD className="text-right tabular-nums">{fmtEuro(i.value)}</TD>
                    {canEdit && <TD className="text-right"><RemoveItemButton url={`/api/v1/supplier-returns/${r.id}/items/${i.id}`} label={`Position ${i.lineNo} entfernen`} /></TD>}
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
              {r.receipt && r.receiptLines.every((l) => Number(l.returnable) <= 0) ? (
                <Alert variant="info">Aus diesem Wareneingang ist bereits alles zurückgesendet oder in offenen Rücksendungen erfasst.</Alert>
              ) : (
                <SupplierReturnItemForm returnId={r.id} receiptLines={r.receiptLines} locations={r.locations} hasReceipt={!!r.receipt} />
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
