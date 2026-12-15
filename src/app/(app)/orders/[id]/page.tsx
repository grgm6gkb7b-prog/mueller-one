import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { Qty } from "@/components/inventory/nav";
import { SalesTabs } from "@/components/sales/nav";
import { HandoverDialog, SalesActionButton, SalesAddItemForm, SalesCancelDialog, SalesHeaderForm, SalesItemEditor, SalesPdfLink } from "@/components/sales/order-forms";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";
import { fmtEuro } from "@/modules/inventory/labels";
import { ORDER_STATUS_LABELS, ORDER_STATUS_VARIANT } from "@/modules/purchasing/labels";
import type { PurchaseOrderStatus } from "@/modules/purchasing/schema";
import { CUSTOMER_TYPE_LABELS, FULFILLMENT_LABELS, SALES_ACTION_LABELS, SALES_STATUS_LABELS, SALES_STATUS_VARIANT } from "@/modules/sales/labels";
import { getSalesOrder } from "@/modules/sales/orders";
import { CustomerReturnFromOrderButton } from "@/components/returns/forms";
import { orderPaymentStatus } from "@/modules/pos/service";
import { customerReturnsForOrder } from "@/modules/returns/customer";
import { CUSTOMER_RETURN_STATUS_LABELS, RETURN_STATUS_VARIANT } from "@/modules/returns/labels";
import { hasPermission } from "@/server/authz/guard";
import { NotFoundError } from "@/server/errors";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Kundenauftrag" };

const fmtDate = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("de-DE") : "–");
const pct = (v: string) => `${Number(v).toLocaleString("de-DE", { maximumFractionDigits: 2 })} %`;

function historyText(action: string, changes: Record<string, unknown>): string {
  const c = changes as { articleNumber?: string; reason?: string; receipt?: string; purchaseOrders?: string[]; lines?: unknown[] };
  if (action.startsWith("ITEM_")) return c.articleNumber ? `Artikel ${c.articleNumber}` : "";
  if (action === "CLOSE" || action === "CANCEL") return c.reason ? `Grund: ${c.reason}` : "";
  if (action.endsWith("_FROM_RECEIPT")) return c.receipt ?? "";
  if (action === "PROCURE" && Array.isArray(c.purchaseOrders)) return c.purchaseOrders.join(", ");
  if (action === "HANDOVER" && Array.isArray(c.lines)) return `${c.lines.length} Position(en)`;
  return "";
}

export default async function SalesOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "order.read")) return <Forbidden />;
  const { id } = await params;
  const o = await getSalesOrder(ctx, id).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const canManage = hasPermission(ctx, "order.manage");
  const canFulfill = hasPermission(ctx, "order.fulfill");
  const canProcure = hasPermission(ctx, "purchase.order");
  const editable = o.status === "QUOTE" || o.status === "DRAFT";
  const active = ["CONFIRMED", "READY", "PARTIALLY_DELIVERED"].includes(o.status);
  const confirmed = !editable && o.status !== "CANCELLED";
  const hasOpen = o.items.some((i) => Number(i.open) > 0);
  const missingReservation = active && o.items.some((i) => Number(i.shortfall) > 0 && Number(i.free) > 0);
  const delivered = o.handovers.length > 0;
  const openPos = o.purchaseOrders.filter((p) => p.open);
  const returns = await customerReturnsForOrder(ctx, o.id);
  const payment = await orderPaymentStatus(ctx, o.id);
  const canReturn = hasPermission(ctx, "return.customer") && ["PARTIALLY_DELIVERED", "COMPLETED", "CLOSED"].includes(o.status) && delivered;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href="/orders" className="hover:underline">← Angebote und Aufträge</Link>}
        title={`${o.isQuote ? "Angebot" : "Auftrag"} ${o.number} · ${o.customer.name}`}
        description={`${FULFILLMENT_LABELS[o.fulfillment]} · Wunschtermin ${fmtDate(o.requestedDate)}${o.isQuote ? ` · gültig bis ${fmtDate(o.quoteValidUntil)}` : ""}${o.customerReference ? ` · ${o.customerReference}` : ""} · Markt ${o.store.code}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={SALES_STATUS_VARIANT[o.status]}>{SALES_STATUS_LABELS[o.status]}</Badge>
            {o.overdue && <Badge variant="danger">Termin überschritten</Badge>}
            {o.status === "QUOTE" && <SalesPdfLink orderId={o.id} type="quote" />}
            {confirmed && <SalesPdfLink orderId={o.id} type="confirmation" />}
            {active && <SalesPdfLink orderId={o.id} type="pickup" />}
          </div>
        }
      />
      <SalesTabs current="/orders" />

      {(o.status === "CLOSED" || o.status === "CANCELLED") && (
        <Alert variant="warning" title={`${o.status === "CLOSED" ? "Rest storniert" : "Storniert"} am ${formatDateTime(o.closedAt!)} von ${o.closedByName}`}>{o.closeReason}</Alert>
      )}
      {o.status === "READY" && <Alert variant="info" title="Ware liegt bereit">Alle offenen Mengen sind reserviert. Bitte den Kunden {o.customer.phone ? `unter ${o.customer.phone} ` : ""}informieren.</Alert>}
      {o.warnings.length > 0 && (
        <Alert variant="warning" title="Hinweise">
          <ul className="list-disc pl-5">{o.warnings.map((w) => <li key={w.code}>{w.message}</li>)}</ul>
        </Alert>
      )}

      {(canManage || canFulfill || canProcure || canReturn) && (
        <div className="flex flex-wrap items-start gap-2">
          {canReturn && <CustomerReturnFromOrderButton orderId={o.id} />}
          {editable && canManage && (
            <>
              <SalesActionButton url={`/api/v1/customer-orders/${o.id}/confirm`} body={{ version: o.version }} label={o.isQuote ? "Angebot annehmen und bestätigen" : "Auftrag bestätigen und reservieren"} icon="confirm" variant="accent" />
              <SalesHeaderForm
                orderId={o.id}
                version={o.version}
                isQuote={o.isQuote}
                customerLocked={false}
                canCreateCustomer={hasPermission(ctx, "customer.manage")}
                initial={{ ...o, customer: { id: o.customer.id, customerNumber: o.customer.customerNumber, name: o.customer.name, city: null } }}
              />
            </>
          )}
          {active && canFulfill && hasOpen && <HandoverDialog orderId={o.id} items={o.items} />}
          {missingReservation && canManage && <SalesActionButton url={`/api/v1/customer-orders/${o.id}/reserve`} label="Freien Bestand reservieren" icon="reserve" />}
          {active && canProcure && o.toProcureLines > 0 && <SalesActionButton url={`/api/v1/customer-orders/${o.id}/procure`} label="Fehlware beim Lieferanten bestellen" icon="procure" />}
          {active && canManage && !delivered && <SalesActionButton url={`/api/v1/customer-orders/${o.id}/reopen`} label="Zur Bearbeitung öffnen" icon="reopen" />}
          {canManage && !["COMPLETED", "CLOSED", "CANCELLED"].includes(o.status) && <SalesCancelDialog orderId={o.id} partial={o.status === "PARTIALLY_DELIVERED"} isQuote={o.isQuote} hasPurchaseOrders={openPos.length > 0} />}
        </div>
      )}

      <div className={editable && canManage ? "grid gap-5 lg:grid-cols-[minmax(0,1fr)_24rem]" : "space-y-5"}>
        <Card>
          <CardHeader>
            <CardTitle>Positionen ({o.items.length})</CardTitle>
            <CardDescription>
              Summe {fmtEuro(o.totals.gross)} brutto · netto {fmtEuro(o.totals.net)} · MwSt {fmtEuro(o.totals.tax)}{Number(o.totals.discount) > 0 && ` · Rabatt ${fmtEuro(o.totals.discount)}`}
            </CardDescription>
          </CardHeader>
          {o.items.length === 0 ? (
            <EmptyState title="Noch keine Positionen" description={editable && canManage ? "Füge rechts Artikel hinzu. Der Preis kommt aus dem Regal." : undefined} />
          ) : (
            <Table>
              <THead>
                <tr>
                  <TH className="w-10">Pos.</TH><TH>Artikel</TH><TH className="text-right">Menge</TH><TH className="text-right">Preis</TH><TH className="text-right">Summe</TH>
                  {editable ? <TH className="text-right">Frei im Markt</TH> : <><TH className="text-right">Ausgegeben</TH><TH className="text-right">Reserviert</TH><TH className="text-right">Fehlt</TH></>}
                  {editable && canManage && <TH />}
                </tr>
              </THead>
              <TBody>
                {o.items.map((i) => (
                  <TR key={i.id}>
                    <TD className="tabular-nums">{i.lineNo}</TD>
                    <TD>
                      <span className="font-mono text-xs">{i.articleNumber}</span> {i.name}
                      {i.reservations.length > 0 && <div className="text-xs text-muted-foreground">reserviert an {i.reservations.map((r) => `${r.locationCode} (${Number(r.quantity).toLocaleString("de-DE")})`).join(", ")}</div>}
                      {i.hints.length > 0 && <div className="flex flex-wrap gap-1 pt-0.5">{i.hints.map((h) => <Badge key={h.code} variant="warning" title={h.message}>{h.message}</Badge>)}</div>}
                      {i.note && <div className="text-xs text-muted-foreground">{i.note}</div>}
                    </TD>
                    <TD className="text-right"><Qty value={i.quantity} unit={i.unit} /></TD>
                    <TD className="text-right tabular-nums">
                      {fmtEuro(i.unitPrice)}
                      {Number(i.discountPercent) > 0 && <div className="text-xs text-muted-foreground">− {pct(i.discountPercent)}</div>}
                    </TD>
                    <TD className="text-right tabular-nums">{fmtEuro(i.gross)}</TD>
                    {editable ? (
                      <TD className="text-right"><Qty value={i.free} unit={i.unit} /></TD>
                    ) : (
                      <>
                        <TD className="text-right"><Qty value={i.delivered} /></TD>
                        <TD className="text-right"><Qty value={i.reserved} /></TD>
                        <TD className="text-right">
                          {Number(i.shortfall) > 0 ? <Qty value={i.shortfall} /> : Number(i.open) > 0 ? <Badge variant="success">bereit</Badge> : <Badge variant="success">erledigt</Badge>}
                          {Number(i.onOrder) > 0 && <div className="text-xs text-muted-foreground">bestellt {Number(i.onOrder).toLocaleString("de-DE")}</div>}
                        </TD>
                      </>
                    )}
                    {editable && canManage && <TD><SalesItemEditor orderId={o.id} item={i} /></TD>}
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
          {o.totals.groups.length > 1 && (
            <CardContent className="text-xs text-muted-foreground">
              {o.totals.groups.map((g) => `${pct(g.ratePercent)} MwSt: ${fmtEuro(g.tax)} auf ${fmtEuro(g.net)} netto`).join(" · ")}
            </CardContent>
          )}
        </Card>
        {editable && canManage && (
          <Card className="h-fit">
            <CardHeader><CardTitle>Position hinzufügen</CardTitle></CardHeader>
            <CardContent><SalesAddItemForm orderId={o.id} /></CardContent>
          </Card>
        )}
      </div>

      <SectionTabs
        sections={[
          { id: "kunde", label: "Kunde", content: (
        <Card>
          <CardHeader><CardTitle>Kunde</CardTitle></CardHeader>
          <CardContent className="space-y-1.5 text-sm">
            <p className="flex justify-between gap-2"><span className="text-muted-foreground">Kunde</span>{hasPermission(ctx, "customer.read") ? <Link className="hover:underline" href={`/customers/${o.customer.id}`}>{o.customer.customerNumber} {o.customer.name}</Link> : o.customer.name}</p>
            <p className="flex justify-between gap-2"><span className="text-muted-foreground">Kundenart</span>{CUSTOMER_TYPE_LABELS[o.customer.type as keyof typeof CUSTOMER_TYPE_LABELS] ?? o.customer.type}</p>
            {o.customer.contactPerson && <p className="flex justify-between gap-2"><span className="text-muted-foreground">Ansprechpartner</span>{o.customer.contactPerson}</p>}
            <p className="flex justify-between gap-2"><span className="text-muted-foreground">Telefon</span>{o.customer.phone ?? "–"}</p>
            <p className="flex justify-between gap-2"><span className="text-muted-foreground">E-Mail</span>{o.customer.email ?? "–"}</p>
            <p className="flex justify-between gap-2"><span className="text-muted-foreground">Anschrift</span><span className="text-right">{o.customer.addressLines.join(", ") || "–"}</span></p>
            {o.fulfillment === "DELIVERY" && <p className="flex justify-between gap-2"><span className="text-muted-foreground">Lieferanschrift</span><span className="whitespace-pre-line text-right">{o.deliveryAddress ?? "wie Kundenanschrift"}</span></p>}
            {o.note && <p className="border-t pt-2"><span className="text-muted-foreground">Hinweis für den Kunden:</span> {o.note}</p>}
            {o.internalNote && <p><span className="text-muted-foreground">Intern:</span> {o.internalNote}</p>}
          </CardContent>
        </Card>
          ) },
          { id: "bestellungen", label: "Lieferantenbestellungen", count: o.purchaseOrders.length, content: (
        <Card>
          <CardHeader><CardTitle>Bestellungen beim Lieferanten</CardTitle><CardDescription>Ware, die für diesen Auftrag bestellt wurde, wird beim Wareneingang automatisch reserviert.</CardDescription></CardHeader>
          {o.purchaseOrders.length === 0 ? (
            <EmptyState title="Keine Kundenbestellung" />
          ) : (
            <Table>
              <THead><tr><TH>Bestellung</TH><TH>Lieferant</TH><TH>Status</TH></tr></THead>
              <TBody>
                {o.purchaseOrders.map((p) => (
                  <TR key={p.id}>
                    <TD>{hasPermission(ctx, "purchase.read") ? <Link className="font-mono text-xs hover:underline" href={`/purchasing/${p.id}`}>{p.number}</Link> : <span className="font-mono text-xs">{p.number}</span>}</TD>
                    <TD>{p.supplierName}</TD>
                    <TD><Badge variant={ORDER_STATUS_VARIANT[p.status as PurchaseOrderStatus]}>{ORDER_STATUS_LABELS[p.status as PurchaseOrderStatus]}</Badge></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
          ) },
          { id: "bezahlung", label: "Bezahlung", content: payment ? (
        <Card>
          <CardHeader><CardTitle>Bezahlung an der Kasse</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p>
              Auftragswert {fmtEuro(payment.due)} · bezahlt {fmtEuro(payment.paid)} ·{" "}
              {Number(payment.open) === 0 ? <Badge variant="success">vollständig bezahlt</Badge> : Number(payment.open) > 0 ? <span className="font-medium">offen {fmtEuro(payment.open)}</span> : <span className="font-medium text-danger">Rückzahlung {fmtEuro(-Number(payment.open))}</span>}
            </p>
            {Number(payment.open) !== 0 && <p className="text-muted-foreground">An der Kasse unter „Kundenauftrag“ die Nummer {o.number} eingeben. Die Ware wird nur bei der Ausgabe gebucht, nicht an der Kasse.</p>}
            {payment.receipts.length > 0 && (
              <ul className="text-xs">
                {payment.receipts.map((r) => <li key={r.id}><Link className="font-mono hover:underline" href={`/pos/receipts/${r.id}`}>{r.number}</Link> · {formatDateTime(r.completedAt)} · {fmtEuro(r.amount)}</li>)}
              </ul>
            )}
          </CardContent>
        </Card>
          ) : null },
          { id: "ausgaben", label: "Ausgaben", count: o.handovers.length, content: o.handovers.length > 0 ? (
        <Card>
          <CardHeader><CardTitle>Ausgaben an den Kunden</CardTitle></CardHeader>
          <Table>
            <THead><tr><TH>Zeitpunkt</TH><TH>Artikel</TH><TH>Person</TH><TH>Notiz</TH></tr></THead>
            <TBody>
              {o.handovers.map((h) => (
                <TR key={h.postingId}>
                  <TD className="whitespace-nowrap">{formatDateTime(h.postedAt)}</TD>
                  <TD>{h.lines.map((l, n) => <div key={n}><Qty value={l.quantity} unit={l.unit} /> <span className="font-mono text-xs">{l.articleNumber}</span> {l.name}</div>)}</TD>
                  <TD>{h.byName}</TD>
                  <TD className="text-sm text-muted-foreground">{h.note ?? ""}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
          ) : null },
          { id: "retouren", label: "Retouren", count: returns.length, content: returns.length > 0 ? (
        <Card>
          <CardHeader><CardTitle>Retouren</CardTitle></CardHeader>
          <Table>
            <THead><tr><TH>Nummer</TH><TH>Angelegt</TH><TH className="text-right">Positionen</TH><TH className="text-right">Erstattung</TH><TH>Status</TH></tr></THead>
            <TBody>
              {returns.map((r) => (
                <TR key={r.id}>
                  <TD><Link className="font-mono text-xs hover:underline" href={`/returns/customer/${r.id}`}>{r.number}</Link></TD>
                  <TD className="whitespace-nowrap">{formatDateTime(r.createdAt)} · {r.createdByName}</TD>
                  <TD className="text-right tabular-nums">{r.lines}</TD>
                  <TD className="text-right tabular-nums">{fmtEuro(r.total)}</TD>
                  <TD><Badge variant={RETURN_STATUS_VARIANT[r.status]}>{CUSTOMER_RETURN_STATUS_LABELS[r.status]}</Badge></TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
          ) : null },
          { id: "verlauf", label: "Verlauf", count: o.history.length, content: (
      <Card>
        <CardHeader><CardTitle>Verlauf</CardTitle><CardDescription>Jede Änderung wird unveränderlich protokolliert.</CardDescription></CardHeader>
        <Table>
          <THead><tr><TH>Zeitpunkt</TH><TH>Aktion</TH><TH>Details</TH><TH>Person</TH></tr></THead>
          <TBody>
            {o.history.map((h) => (
              <TR key={h.id}>
                <TD className="whitespace-nowrap">{formatDateTime(h.createdAt)}</TD>
                <TD>{SALES_ACTION_LABELS[h.action] ?? h.action}</TD>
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
