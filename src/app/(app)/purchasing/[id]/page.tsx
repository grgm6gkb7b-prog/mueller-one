import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { AddItemForm, CancelOrderDialog, ConfirmDialog, DecisionButtons, ItemEditor, OrderActionButton, OrderHeaderForm, PdfLink } from "@/components/purchasing/order-forms";
import { PurchasingTabs } from "@/components/purchasing/nav";
import { Qty } from "@/components/inventory/nav";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";
import { fmtEuro, RECEIPT_STATUS_LABELS, RECEIPT_STATUS_VARIANT } from "@/modules/inventory/labels";
import { loadLocationOptions } from "@/modules/inventory/settings";
import { invoicesForOrder } from "@/modules/purchasing/invoices";
import { INVOICE_STATUS_LABELS, INVOICE_STATUS_VARIANT, ORDER_SOURCE_LABELS, ORDER_STATUS_LABELS, ORDER_STATUS_VARIANT } from "@/modules/purchasing/labels";
import { getOrder } from "@/modules/purchasing/orders";
import { hasPermission } from "@/server/authz/guard";
import { NotFoundError } from "@/server/errors";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Bestellung" };

const fmtDate = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("de-DE") : "–");

const ACTION_LABELS: Record<string, string> = {
  CREATE: "angelegt",
  UPDATE: "Kopfdaten geändert",
  ITEM_ADD: "Position hinzugefügt",
  ITEM_UPDATE: "Position geändert",
  ITEM_REMOVE: "Position entfernt",
  SUBMIT: "übermittelt",
  APPROVE: "freigegeben",
  REJECT: "abgelehnt",
  REOPEN: "zur Bearbeitung zurückgeholt",
  ORDERED: "an Lieferanten übermittelt",
  CONFIRM: "Auftragsbestätigung erfasst",
  RECEIPT_POSTED: "Wareneingang gebucht",
  RECEIPT_REVERSED: "Wareneingang storniert",
  CLOSE: "Rest storniert, abgeschlossen",
  CANCEL: "storniert",
};

function historyText(action: string, changes: Record<string, unknown>): string {
  const c = changes as Record<string, unknown> & { articleNumber?: string; value?: string; reason?: string; comment?: string; receipt?: string };
  if (action === "SUBMIT") return `Wert ${fmtEuro(String(c.value))}${c.approvalRequired ? ", Freigabe erforderlich" : ", automatisch freigegeben"}`;
  if (action.startsWith("ITEM_")) return c.articleNumber ? `Artikel ${c.articleNumber}` : "";
  if (action === "REJECT" || action === "APPROVE") return c.comment ? `„${c.comment}“` : "";
  if (action === "CLOSE" || action === "CANCEL") return c.reason ? `Grund: ${c.reason}` : "";
  if (action.startsWith("RECEIPT_")) return c.receipt ?? "";
  return "";
}

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "purchase.read")) return <Forbidden />;
  const { id } = await params;
  let o: Awaited<ReturnType<typeof getOrder>>;
  try {
    o = await getOrder(ctx, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const canOrder = hasPermission(ctx, "purchase.order");
  const canApprove = hasPermission(ctx, "purchase.approve") && o.submittedById !== ctx.userId;
  const draft = o.status === "DRAFT";
  const open = ["ORDERED", "PARTIALLY_RECEIVED"].includes(o.status);
  const delivered = ["ORDERED", "PARTIALLY_RECEIVED", "RECEIVED", "CLOSED"].includes(o.status);
  const locations = draft && canOrder ? (await loadLocationOptions(ctx.organizationId)).map((l) => ({ id: l.id, label: l.label })) : [];
  const canReceive = open && hasPermission(ctx, "receiving.process");
  const invoices = delivered ? await invoicesForOrder(ctx, o.id) : [];
  const canInvoice = canOrder && delivered && o.items.some((i) => Number(i.receivedQuantity) > 0);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href="/purchasing" className="hover:underline">← Bestellungen</Link>}
        title={`${o.number} · ${o.supplier.name}`}
        description={`Lieferort ${o.deliveryLocationLabel} · Liefertermin ${fmtDate(o.dueDate)}${o.confirmedDeliveryDate ? " (bestätigt)" : ""}${o.confirmationNumber ? ` · AB ${o.confirmationNumber}` : ""} · ${ORDER_SOURCE_LABELS[o.source]}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={ORDER_STATUS_VARIANT[o.status]}>{ORDER_STATUS_LABELS[o.status]}</Badge>
            {o.overdue && <Badge variant="danger">überfällig</Badge>}
            <PdfLink orderId={o.id} />
          </div>
        }
      />
      <PurchasingTabs current="/purchasing" />

      {o.customerOrder && (
        <Alert variant="info" title={`Kundenbestellung für ${o.customerOrder.customerName}`}>
          Ware aus dieser Bestellung wird beim Wareneingang für den Auftrag{" "}
          {hasPermission(ctx, "order.read") ? <Link className="underline" href={`/orders/${o.customerOrder.id}`}>{o.customerOrder.number}</Link> : o.customerOrder.number} reserviert und zählt nicht als Zulauf für den Bestellvorschlag.
        </Alert>
      )}
      {o.rejectionComment && draft && <Alert variant="warning" title="Abgelehnt – bitte überarbeiten">{o.rejectionComment}</Alert>}
      {o.status === "PENDING_APPROVAL" && (
        <Alert variant="warning" title={`Wartet auf Freigabe – übermittelt am ${formatDateTime(o.submittedAt!)} von ${o.submittedByName}`}>
          Der Bestellwert {fmtEuro(o.totals.value)} liegt über der Freigabeschwelle von {fmtEuro(o.approvalThreshold)}. Eine zweite Person mit Freigaberecht entscheidet.
          {hasPermission(ctx, "purchase.approve") && !canApprove && " Sie haben die Bestellung selbst übermittelt und können sie deshalb nicht freigeben."}
        </Alert>
      )}
      {o.status === "APPROVED" && (
        <Alert variant="info" title={`Freigegeben ${o.approvedAt ? `am ${formatDateTime(o.approvedAt)}` : ""} – ${o.approvedByName}`}>
          Bestellschein als PDF an {o.supplier.orderEmail ?? o.supplier.email ?? "den Lieferanten"} senden und danach als übermittelt kennzeichnen. Erst dann kann Ware gegen die Bestellung eingehen.
        </Alert>
      )}
      {(o.status === "CLOSED" || o.status === "CANCELLED") && (
        <Alert variant="warning" title={`${o.status === "CLOSED" ? "Rest storniert" : "Storniert"} am ${formatDateTime(o.closedAt!)} von ${o.closedByName}`}>{o.closeReason}</Alert>
      )}
      {o.warnings.length > 0 && (
        <Alert variant="warning" title="Hinweise">
          <ul className="list-disc pl-5">{o.warnings.map((w) => <li key={w.code}>{w.message}</li>)}</ul>
        </Alert>
      )}

      {(canOrder || canApprove || canReceive) && (
        <div className="flex flex-wrap items-start gap-2">
          {draft && canOrder && (
            <>
              <OrderActionButton url={`/api/v1/purchase-orders/${o.id}/submit`} label={o.warnings.some((w) => w.code === "APPROVAL_NEEDED") ? "Zur Freigabe übermitteln" : "Bestellung freigeben"} icon="send" variant="accent" />
              <OrderHeaderForm orderId={o.id} version={o.version} initial={o} locations={locations} />
            </>
          )}
          {o.status === "PENDING_APPROVAL" && canApprove && <DecisionButtons orderId={o.id} />}
          {o.status === "PENDING_APPROVAL" && canOrder && <OrderActionButton url={`/api/v1/purchase-orders/${o.id}/reopen`} label="Zur Bearbeitung zurückholen" icon="reopen" />}
          {o.status === "APPROVED" && canOrder && <OrderActionButton url={`/api/v1/purchase-orders/${o.id}/ordered`} label="Als übermittelt kennzeichnen" icon="ordered" variant="accent" />}
          {open && canOrder && <ConfirmDialog orderId={o.id} initial={o} />}
          {canReceive && (
            <Link href={`/goods-receipts?order=${o.id}`} className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm font-medium hover:bg-muted">Wareneingang erfassen</Link>
          )}
          {canInvoice && (
            <Link href={`/purchasing/invoices?order=${o.id}`} className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm font-medium hover:bg-muted">Rechnung erfassen</Link>
          )}
          {canOrder && !["RECEIVED", "CLOSED", "CANCELLED"].includes(o.status) && <CancelOrderDialog orderId={o.id} partial={o.status === "PARTIALLY_RECEIVED"} />}
        </div>
      )}

      <div className={draft && canOrder ? "grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]" : "space-y-5"}>
        <Card>
          <CardHeader>
            <CardTitle>Positionen ({o.totals.lines})</CardTitle>
            <CardDescription>Bestellwert netto {fmtEuro(o.totals.value)}{delivered && ` · offen ${fmtEuro(o.totals.openValue)}`}</CardDescription>
          </CardHeader>
          {o.items.length === 0 ? (
            <EmptyState title="Noch keine Positionen" description={draft && canOrder ? "Füge rechts Artikel hinzu oder übernimm den Bestellvorschlag." : undefined} />
          ) : (
            <Table>
              <THead>
                <tr>
                  <TH className="w-10">Pos.</TH><TH>Artikel</TH><TH className="text-right">Bestellt</TH><TH className="text-right">Netto-EK</TH><TH className="text-right">Wert</TH>
                  {delivered && <><TH className="text-right">Geliefert</TH><TH className="text-right">Offen</TH></>}
                  {draft && canOrder && <TH />}
                </tr>
              </THead>
              <TBody>
                {o.items.map((i) => (
                  <TR key={i.id}>
                    <TD className="tabular-nums">{i.lineNo}</TD>
                    <TD>
                      <span className="font-mono text-xs">{i.articleNumber}</span> {i.name}
                      {i.supplierArticleNumber && <div className="text-xs text-muted-foreground">Lief.-Nr. {i.supplierArticleNumber}</div>}
                      {i.hints.length > 0 && <div className="flex flex-wrap gap-1 pt-0.5">{i.hints.map((h) => <Badge key={h.code} variant={h.code === "NEXT_TIER" ? "accent" : "warning"} title={h.message}>{h.message}</Badge>)}</div>}
                      {i.note && <div className="text-xs text-muted-foreground">{i.note}</div>}
                    </TD>
                    <TD className="text-right">
                      <Qty value={i.orderQuantity} unit={i.orderUnit} />
                      {i.orderUnitFactor !== "1" && <div className="text-xs text-muted-foreground">= <Qty value={i.quantity} unit={i.baseUnit} /></div>}
                    </TD>
                    <TD className="text-right tabular-nums">{fmtEuro(i.unitPrice)}<span className="text-xs text-muted-foreground"> /{i.baseUnit}</span></TD>
                    <TD className="text-right tabular-nums">{fmtEuro(i.value)}</TD>
                    {delivered && (
                      <>
                        <TD className="text-right"><Qty value={i.receivedQuantity} unit={i.baseUnit} /></TD>
                        <TD className="text-right">{Number(i.openQuantity) > 0 ? <Qty value={i.openQuantity} unit={i.baseUnit} /> : <Badge variant="success">erledigt</Badge>}</TD>
                      </>
                    )}
                    {draft && canOrder && <TD><ItemEditor orderId={o.id} item={i} /></TD>}
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
        {draft && canOrder && (
          <Card className="h-fit">
            <CardHeader><CardTitle>Position hinzufügen</CardTitle></CardHeader>
            <CardContent><AddItemForm orderId={o.id} /></CardContent>
          </Card>
        )}
      </div>

      <SectionTabs
        sections={[
          { id: "wareneingaenge", label: "Wareneingänge", count: o.receipts.length, content: (
        <Card>
          <CardHeader><CardTitle>Wareneingänge</CardTitle></CardHeader>
          {o.receipts.length === 0 ? (
            <EmptyState title="Noch keine Lieferung" />
          ) : (
            <Table>
              <THead><tr><TH>Wareneingang</TH><TH>Lieferschein</TH><TH>Status</TH></tr></THead>
              <TBody>
                {o.receipts.map((r) => (
                  <TR key={r.id}>
                    <TD>{hasPermission(ctx, "receiving.process") ? <Link className="font-mono text-xs hover:underline" href={`/goods-receipts/${r.id}`}>{r.number}</Link> : <span className="font-mono text-xs">{r.number}</span>}<div className="text-xs text-muted-foreground">{formatDateTime(r.postedAt ?? r.createdAt)}</div></TD>
                    <TD>{r.deliveryNoteNumber}</TD>
                    <TD><Badge variant={RECEIPT_STATUS_VARIANT[r.status as keyof typeof RECEIPT_STATUS_VARIANT]}>{RECEIPT_STATUS_LABELS[r.status as keyof typeof RECEIPT_STATUS_LABELS]}</Badge></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
          ) },
          { id: "lieferant", label: "Lieferant", content: (
        <Card>
          <CardHeader><CardTitle>Lieferant</CardTitle></CardHeader>
          <CardContent className="space-y-1.5 text-sm">
            <p className="flex justify-between gap-2"><span className="text-muted-foreground">Lieferant</span>{hasPermission(ctx, "supplier.read") ? <Link className="hover:underline" href={`/suppliers/${o.supplier.id}`}>{o.supplier.label}</Link> : o.supplier.label}</p>
            <p className="flex justify-between gap-2"><span className="text-muted-foreground">Bestell-E-Mail</span>{o.supplier.orderEmail ?? o.supplier.email ?? "–"}</p>
            <p className="flex justify-between gap-2"><span className="text-muted-foreground">Unsere Kundennummer</span>{o.supplier.customerNumber ?? "–"}</p>
            <p className="flex justify-between gap-2"><span className="text-muted-foreground">Mindestbestellwert</span>{o.supplier.minOrderValue ? fmtEuro(o.supplier.minOrderValue) : "–"}</p>
            <p className="flex justify-between gap-2"><span className="text-muted-foreground">Frachtfrei ab</span>{o.supplier.freeFreightFrom ? fmtEuro(o.supplier.freeFreightFrom) : "–"}</p>
            <p className="flex justify-between gap-2"><span className="text-muted-foreground">Zahlungsbedingungen</span>{o.supplier.paymentTerms ?? "–"}</p>
            {o.note && <p className="border-t pt-2"><span className="text-muted-foreground">Hinweis:</span> {o.note}</p>}
          </CardContent>
        </Card>
          ) },
          { id: "rechnungen", label: "Rechnungen", count: invoices.length, content: delivered ? (
        <Card>
          <CardHeader><CardTitle>Rechnungen</CardTitle><CardDescription>Abgleich gegen Bestellung und Wareneingang.</CardDescription></CardHeader>
          {invoices.length === 0 ? (
            <EmptyState title="Noch keine Rechnung erfasst" />
          ) : (
            <Table>
              <THead><tr><TH>Beleg</TH><TH>Rechnung</TH><TH>Datum</TH><TH className="text-right">Brutto</TH><TH>Status</TH></tr></THead>
              <TBody>
                {invoices.map((r) => (
                  <TR key={r.id}>
                    <TD><Link className="font-mono text-xs hover:underline" href={`/purchasing/invoices/${r.id}`}>{r.number}</Link></TD>
                    <TD>{r.supplierInvoiceNumber}</TD>
                    <TD>{fmtDate(r.invoiceDate)}</TD>
                    <TD className="whitespace-nowrap text-right tabular-nums">{fmtEuro(r.grossTotal)}</TD>
                    <TD><Badge variant={INVOICE_STATUS_VARIANT[r.status]}>{INVOICE_STATUS_LABELS[r.status]}</Badge></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
          ) : null },
          { id: "verlauf", label: "Verlauf", content: (
      <Card>
        <CardHeader><CardTitle>Verlauf</CardTitle><CardDescription>Jede Änderung wird unveränderlich protokolliert.</CardDescription></CardHeader>
        <Table>
          <THead><tr><TH>Zeitpunkt</TH><TH>Aktion</TH><TH>Details</TH><TH>Person</TH></tr></THead>
          <TBody>
            {o.history.map((h) => (
              <TR key={h.id}>
                <TD className="whitespace-nowrap">{formatDateTime(h.createdAt)}</TD>
                <TD>{ACTION_LABELS[h.action] ?? h.action}</TD>
                <TD className="text-sm text-muted-foreground">{historyText(h.action, h.changes)}</TD>
                <TD>{h.userName ?? "–"}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Card>
          ) },
        ]}
      />
    </div>
  );
}
