import { CircleCheck, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { Qty } from "@/components/inventory/nav";
import { AddInvoiceLineForm, CancelInvoiceDialog, InvoiceActionButton, InvoiceDecisionButtons, InvoiceHeaderDialog, InvoiceLineEditor } from "@/components/purchasing/invoice-forms";
import { PurchasingTabs } from "@/components/purchasing/nav";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";
import { fmtEuro } from "@/modules/inventory/labels";
import { getInvoice } from "@/modules/purchasing/invoices";
import { INVOICE_STATUS_LABELS, INVOICE_STATUS_VARIANT } from "@/modules/purchasing/labels";
import { hasPermission } from "@/server/authz/guard";
import { NotFoundError } from "@/server/errors";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Rechnung" };

const fmtDate = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("de-DE") : "–");
const fmtPrice = (v: string) => Number(v).toLocaleString("de-DE", { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 4 });
const fmtPct = (v: string) => `${Number(v) > 0 ? "+" : ""}${Number(v).toLocaleString("de-DE", { maximumFractionDigits: 1 })} %`;

const ACTION_LABELS: Record<string, string> = {
  CREATE: "erfasst",
  UPDATE: "Kopfdaten geändert",
  ITEM_ADD: "Position hinzugefügt",
  ITEM_UPDATE: "Position geändert",
  ITEM_REMOVE: "Position entfernt",
  SUBMIT: "abgeschlossen und abgeglichen",
  APPROVE: "Abweichung freigegeben",
  DISPUTE: "beanstandet",
  REOPEN: "wieder in Bearbeitung",
  CANCEL: "storniert",
};

function historyText(action: string, c: Record<string, unknown>): string {
  if (action === "SUBMIT") return `Brutto ${fmtEuro(String(c.gross))}, ${c.approved ? "ohne Abweichung, automatisch freigegeben" : `${c.deviations} Abweichung(en), ${fmtEuro(String(c.deviationAmount))} mehr`}`;
  if (action.startsWith("ITEM_")) return c.articleNumber ? `Artikel ${c.articleNumber}` : "";
  if (action === "APPROVE" || action === "DISPUTE") return c.comment ? `„${c.comment}“` : "";
  if (action === "CANCEL") return c.reason ? `Grund: ${c.reason}` : "";
  if (action === "CREATE") return `Bestellung ${c.order}, ${c.lines} Position(en) vorbelegt`;
  return "";
}

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "purchase.read")) return <Forbidden />;
  const { id } = await params;
  let r: Awaited<ReturnType<typeof getInvoice>>;
  try {
    r = await getInvoice(ctx, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const canCapture = hasPermission(ctx, "purchase.order");
  const mayApprove = hasPermission(ctx, "purchase.approve");
  const canDecide = mayApprove && r.submittedById !== ctx.userId;
  const draft = r.status === "DRAFT";
  const m = r.match;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href="/purchasing/invoices" className="hover:underline">← Rechnungen</Link>}
        title={`${r.number} · Rechnung ${r.supplierInvoiceNumber}`}
        description={`${r.supplier.label} · Bestellung ${r.order.number} · Rechnungsdatum ${fmtDate(r.invoiceDate)}${r.dueDate ? ` · fällig ${fmtDate(r.dueDate)}` : ""}${r.supplier.paymentTerms ? ` · ${r.supplier.paymentTerms}` : ""}`}
        actions={<Badge variant={INVOICE_STATUS_VARIANT[r.status]}>{INVOICE_STATUS_LABELS[r.status]}</Badge>}
      />
      <PurchasingTabs current="/purchasing/invoices" />

      {r.status === "APPROVED" && (
        <Alert variant="success" title={`Zur Zahlung freigegeben ${r.decidedAt ? `am ${formatDateTime(r.decidedAt)}` : ""} – ${r.decidedByName}`}>{r.decisionComment ?? "Menge und Preis stimmen mit Bestellung und Lieferung überein."}</Alert>
      )}
      {r.status === "PENDING_APPROVAL" && (
        <Alert variant="warning" title={`Abweichung – wartet auf Freigabe (abgeschlossen am ${formatDateTime(r.submittedAt!)} von ${r.submittedByName})`}>
          Eine zweite Person mit Freigaberecht gibt die Rechnung trotz Abweichung frei oder beanstandet sie beim Lieferanten.
          {mayApprove && !canDecide && " Sie haben die Rechnung selbst abgeschlossen und können deshalb nicht entscheiden."}
        </Alert>
      )}
      {r.status === "DISPUTED" && (
        <Alert variant="danger" title={`Beanstandet am ${formatDateTime(r.decidedAt!)} von ${r.decidedByName}`}>
          {r.decisionComment} Nach Korrektur durch den Lieferanten wieder bearbeiten oder stornieren.
        </Alert>
      )}
      {r.status === "CANCELLED" && <Alert variant="warning" title={`Storniert am ${formatDateTime(r.cancelledAt!)} von ${r.cancelledByName}`}>{r.cancelReason}</Alert>}

      {(canCapture || canDecide) && r.status !== "APPROVED" && r.status !== "CANCELLED" && (
        <div className="flex flex-wrap items-start gap-2">
          {draft && canCapture && (
            <>
              <InvoiceActionButton url={`/api/v1/supplier-invoices/${r.id}/submit`} label="Abschließen und abgleichen" icon="submit" variant="accent" />
              <InvoiceHeaderDialog invoiceId={r.id} version={r.version} initial={r} />
            </>
          )}
          {r.status === "PENDING_APPROVAL" && canDecide && <InvoiceDecisionButtons invoiceId={r.id} />}
          {(r.status === "PENDING_APPROVAL" || r.status === "DISPUTED") && canCapture && <InvoiceActionButton url={`/api/v1/supplier-invoices/${r.id}/reopen`} label="Wieder bearbeiten" icon="reopen" />}
          {canCapture && <CancelInvoiceDialog invoiceId={r.id} />}
        </div>
      )}

      {m.deviations.length > 0 ? (
        <Alert variant={r.status === "APPROVED" ? "info" : "warning"} title={`${m.deviations.length} Abweichung${m.deviations.length > 1 ? "en" : ""} gegenüber Bestellung und Lieferung – ${fmtEuro(m.deviationAmount)} netto mehr`}>
          <ul className="list-disc pl-5">{m.deviations.map((d, i) => <li key={i}>{d.message}</li>)}</ul>
        </Alert>
      ) : (
        r.lines.length > 0 && r.status !== "CANCELLED" && <Alert variant="success" title="Keine Abweichung">Menge und Preis aller Positionen passen zu Bestellung und Lieferung (Preistoleranz {Number(r.tolerance.percent).toLocaleString("de-DE")} % und höchstens {fmtEuro(r.tolerance.amount)} je Position).</Alert>
      )}
      {r.missing.length > 0 && (
        <Alert variant="info" title="Geliefert, aber nicht auf dieser Rechnung">
          {r.missing.map((x) => `${x.articleNumber} ${x.name} (${Number(x.openToInvoice).toLocaleString("de-DE")} offen)`).join(", ")}. Das ist zulässig (Teilrechnung); die Menge bleibt für eine spätere Rechnung offen.
        </Alert>
      )}

      <div className={draft && canCapture ? "grid gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]" : "space-y-5"}>
        <Card>
          <CardHeader>
            <CardTitle>Abgleich je Position ({r.lines.length})</CardTitle>
            <CardDescription>Berechenbar ist die gelieferte Menge abzüglich Rücksendungen und bereits berechneter Menge. Preise netto je Basiseinheit.</CardDescription>
          </CardHeader>
          {r.lines.length === 0 ? (
            <EmptyState title="Keine Positionen" description={draft ? "Für diese Bestellung ist keine gelieferte Menge mehr offen. Positionen können rechts ergänzt werden." : undefined} />
          ) : (
            <Table scrollLabel="Abgleich je Position">
              <THead>
                <tr>
                  <TH className="w-10">Pos.</TH><TH>Artikel</TH><TH className="text-right">Berechenbar</TH><TH className="text-right">Berechnet</TH>
                  <TH className="text-right">Preis</TH><TH className="text-right">Netto</TH><TH>Prüfung</TH>
                  {draft && canCapture && <TH />}
                </tr>
              </THead>
              <TBody>
                {r.lines.map((l) => {
                  const bad = l.deviations.length > 0;
                  return (
                    <TR key={l.id}>
                      <TD className="tabular-nums">{l.lineNo}</TD>
                      <TD><span className="font-mono text-xs">{l.articleNumber}</span> {l.name}{l.note && <div className="text-xs text-muted-foreground">{l.note}</div>}</TD>
                      <TD className="text-right">
                        {l.order ? (
                          <>
                            <Qty value={l.order.openToInvoice} unit={l.baseUnit} />
                            <div className="text-xs text-muted-foreground">
                              bestellt {Number(l.order.orderedQuantity).toLocaleString("de-DE")}, geliefert {Number(l.order.receivedQuantity).toLocaleString("de-DE")}
                              {Number(l.order.returnedQuantity) > 0 && `, zurück ${Number(l.order.returnedQuantity).toLocaleString("de-DE")}`}
                              {Number(l.order.invoicedElsewhere) > 0 && `, schon berechnet ${Number(l.order.invoicedElsewhere).toLocaleString("de-DE")}`}
                            </div>
                          </>
                        ) : "nicht bestellt"}
                      </TD>
                      <TD className="text-right"><Qty value={l.quantity} unit={l.baseUnit} /></TD>
                      <TD className="whitespace-nowrap text-right tabular-nums">
                        {fmtPrice(l.unitPrice)}
                        {l.order && <div className="text-xs text-muted-foreground">Bestellung {fmtPrice(l.order.orderPrice)}{l.priceDiffPercent && Number(l.priceDiffPercent) !== 0 ? ` (${fmtPct(l.priceDiffPercent)})` : ""}</div>}
                      </TD>
                      <TD className="whitespace-nowrap text-right tabular-nums">{fmtEuro(l.net)}</TD>
                      <TD className="text-sm">
                        {bad ? (
                          <ul className="space-y-0.5 text-danger">{l.deviations.map((d, i) => <li key={i} className="flex gap-1"><TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />{d.message.replace(/^Pos\. \d+ \([^)]*\):?\s*/, "")}</li>)}</ul>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-success"><CircleCheck className="size-3.5" aria-hidden />passt</span>
                        )}
                        {l.hints.length > 0 && <ul className="text-xs text-muted-foreground">{l.hints.map((h, i) => <li key={i}>{h.message}</li>)}</ul>}
                      </TD>
                      {draft && canCapture && <TD><InvoiceLineEditor invoiceId={r.id} line={l} /></TD>}
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          )}
        </Card>
        {draft && canCapture && (
          <Card className="h-fit">
            <CardHeader><CardTitle>Position hinzufügen</CardTitle><CardDescription>Nicht bestellte Artikel werden als Abweichung markiert.</CardDescription></CardHeader>
            <CardContent><AddInvoiceLineForm invoiceId={r.id} /></CardContent>
          </Card>
        )}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Summen</CardTitle><CardDescription>Steuer je Satz auf die Nettosumme. Der Betrag laut Beleg darf höchstens 5 Cent abweichen.</CardDescription></CardHeader>
          <CardContent className="space-y-1.5 text-sm tabular-nums" data-testid="invoice-totals">
            {m.taxGroups.map((g) => (
              <p key={g.ratePercent} className="flex justify-between gap-2"><span className="text-muted-foreground">Netto {Number(g.ratePercent).toLocaleString("de-DE")} % / USt</span><span>{fmtEuro(g.net)} / {fmtEuro(g.tax)}</span></p>
            ))}
            {Number(r.surchargeNet) > 0 && <p className="flex justify-between gap-2"><span className="text-muted-foreground">davon Fracht und Zuschläge netto</span><span>{fmtEuro(r.surchargeNet)}</span></p>}
            <p className="flex justify-between gap-2 border-t pt-1.5 font-medium"><span>Brutto berechnet</span><span>{fmtEuro(m.gross)}</span></p>
            <p className="flex justify-between gap-2"><span className="text-muted-foreground">Brutto laut Beleg</span><span>{fmtEuro(r.printedGrossTotal)}</span></p>
            {m.totalDifference !== null && Number(m.totalDifference) !== 0 && (
              <p className={`flex justify-between gap-2 ${m.totalMatches ? "text-muted-foreground" : "font-medium text-danger"}`}><span>Differenz</span><span>{fmtEuro(m.totalDifference)}{m.totalMatches ? " (Rundung)" : ""}</span></p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Bezug</CardTitle></CardHeader>
          <CardContent className="space-y-1.5 text-sm">
            <p className="flex justify-between gap-2"><span className="text-muted-foreground">Bestellung</span><Link className="font-mono text-xs hover:underline" href={`/purchasing/${r.order.id}`}>{r.order.number}</Link></p>
            <p className="flex justify-between gap-2"><span className="text-muted-foreground">Lieferant</span>{hasPermission(ctx, "supplier.read") ? <Link className="hover:underline" href={`/suppliers/${r.supplier.id}`}>{r.supplier.label}</Link> : r.supplier.label}</p>
            <p className="flex justify-between gap-2"><span className="text-muted-foreground">Erfasst</span><span>{formatDateTime(r.createdAt)} · {r.createdByName}</span></p>
            {r.note && <p className="border-t pt-2"><span className="text-muted-foreground">Notiz:</span> {r.note}</p>}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Verlauf</CardTitle><CardDescription>Jede Änderung wird unveränderlich protokolliert.</CardDescription></CardHeader>
        <Table>
          <THead><tr><TH>Zeitpunkt</TH><TH>Aktion</TH><TH>Details</TH><TH>Person</TH></tr></THead>
          <TBody>
            {r.history.map((h) => (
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
    </div>
  );
}
