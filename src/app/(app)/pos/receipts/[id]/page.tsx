import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { PosTabs } from "@/components/pos/nav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";
import { fmtEuro } from "@/modules/inventory/labels";
import { POS_LINE_KIND_LABELS, POS_PAYMENT_LABELS, POS_RECEIPT_KIND_LABELS, POS_RECEIPT_STATUS_LABELS, POS_RECEIPT_STATUS_VARIANT, TSE_STATUS_LABELS } from "@/modules/pos/labels";
import { getReceipt } from "@/modules/pos/service";
import { hasPermission } from "@/server/authz/guard";
import { NotFoundError } from "@/server/errors";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Kassenbon" };
const qty = (v: string) => Number(v).toLocaleString("de-DE", { maximumFractionDigits: 3 });

export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "pos.read")) return <Forbidden />;
  const { id } = await params;
  const r = await getReceipt(ctx, id).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href="/pos/receipts" className="hover:underline">← Bonjournal</Link>}
        title={`Bon ${r.number} · ${POS_RECEIPT_KIND_LABELS[r.kind]}`}
        description={`Kasse ${r.register.code} · Schicht ${r.shift.number} · ${r.createdByName} · ${formatDateTime(r.createdAt)}${r.customer ? ` · ${r.customer.name}` : ""}`}
        actions={
          <div className="flex items-center gap-2">
            <Badge variant={POS_RECEIPT_STATUS_VARIANT[r.status]}>{POS_RECEIPT_STATUS_LABELS[r.status]}</Badge>
            {r.status !== "OPEN" && <Button variant="outline" asChild><Link href={`/api/v1/pos/receipts/${r.id}/pdf`} target="_blank" prefetch={false}>Bon drucken</Link></Button>}
          </div>
        }
      />
      <PosTabs current="/pos/receipts" />
      {r.status === "VOIDED" && <Alert variant="warning" title={`Abgebrochen ${formatDateTime(r.voidedAt!)}`}>{r.voidReason}</Alert>}
      {r.note && <Alert variant="info" title="Grund">{r.note}</Alert>}
      {r.tse.status === "FAILED" && <Alert variant="danger" title="TSE ausgefallen">{r.tse.error ?? "Der Vorgang konnte nicht signiert werden."} Der Ausfall steht auf dem Bon.</Alert>}
      {r.tse.mode === "SIMULATION" && <Alert variant="info">TSE-Simulation: Trainingsbeleg, im Laden nicht gültig.</Alert>}
      <Card>
        <CardHeader><CardTitle>Positionen</CardTitle></CardHeader>
        <Table>
          <THead><tr><TH>Pos.</TH><TH>Art</TH><TH>Text</TH><TH className="text-right">Menge</TH><TH className="text-right">Je Einheit</TH><TH className="text-right">Rabatt</TH><TH className="text-right">USt</TH><TH className="text-right">Betrag</TH></tr></THead>
          <TBody>
            {r.lines.map((l) => (
              <TR key={l.id}>
                <TD className="tabular-nums">{l.lineNo}</TD>
                <TD className="text-xs">{POS_LINE_KIND_LABELS[l.kind]}</TD>
                <TD>{l.text}{l.articleNumber && <span className="ml-1 font-mono text-xs text-muted-foreground">{l.articleNumber}</span>}{l.order && <div className="text-xs"><Link className="hover:underline" href={`/orders/${l.order.id}`}>{l.order.number}</Link></div>}{l.customerReturn && <div className="text-xs"><Link className="hover:underline" href={`/returns/customer/${l.customerReturn.id}`}>{l.customerReturn.number}</Link></div>}</TD>
                <TD className="text-right tabular-nums">{qty(l.quantity)} {l.unit ?? ""}</TD>
                <TD className="text-right tabular-nums">{fmtEuro(l.unitPrice)}</TD>
                <TD className="text-right tabular-nums">{Number(l.discountPercent) > 0 ? `${qty(l.discountPercent)} %` : "–"}</TD>
                <TD className="text-right tabular-nums">{qty(l.taxRatePercent)} %</TD>
                <TD className="text-right font-medium tabular-nums">{fmtEuro(l.gross)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
        <CardContent className="space-y-1 pt-4 text-sm">
          <p className="text-lg font-semibold">Summe {fmtEuro(r.total)}</p>
          {r.taxGroups.map((g) => <p key={g.ratePercent} className="text-muted-foreground">{qty(g.ratePercent)} % USt: brutto {fmtEuro(g.gross)}, netto {fmtEuro(g.net)}, Steuer {fmtEuro(g.tax)}</p>)}
          {r.payments.map((p) => <p key={p.id}>{POS_PAYMENT_LABELS[p.method]} {fmtEuro(p.amount)}{p.tendered ? ` (gegeben ${fmtEuro(p.tendered)})` : ""}</p>)}
          {r.changeGiven && Number(r.changeGiven) > 0 && <p>Rückgeld {fmtEuro(r.changeGiven)}</p>}
          {r.postingId && <p className="text-xs text-muted-foreground">Bestand ausgebucht (Verkaufsbuchung)</p>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>TSE</CardTitle></CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[12rem_1fr]">
            <dt className="text-muted-foreground">Status</dt><dd>{TSE_STATUS_LABELS[r.tse.status]} ({r.tse.mode === "SIMULATION" ? "Simulation" : "fiskaly"})</dd>
            <dt className="text-muted-foreground">Transaktion</dt><dd className="tabular-nums">{r.tse.txNumber ?? "–"}</dd>
            <dt className="text-muted-foreground">Signaturzähler</dt><dd className="tabular-nums">{r.tse.signatureCounter ?? "–"}</dd>
            <dt className="text-muted-foreground">Start / Ende</dt><dd>{r.tse.startAt ? formatDateTime(r.tse.startAt) : "–"} / {r.tse.endAt ? formatDateTime(r.tse.endAt) : "–"}</dd>
            <dt className="text-muted-foreground">Seriennummer TSE</dt><dd className="font-mono text-xs break-all">{r.tse.serial ?? "–"}</dd>
            <dt className="text-muted-foreground">Seriennummer Kasse</dt><dd className="font-mono text-xs break-all">{r.tse.clientSerial ?? "–"}</dd>
            <dt className="text-muted-foreground">Prozessdaten</dt><dd className="font-mono text-xs break-all">{r.tse.processData ?? "–"}</dd>
            <dt className="text-muted-foreground">Signatur</dt><dd className="font-mono text-xs break-all">{r.tse.signature ?? "–"}</dd>
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}
