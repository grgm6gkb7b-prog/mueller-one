import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { PosTabs } from "@/components/pos/nav";
import { CloseShiftForm } from "@/components/pos/terminal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";
import { fmtEuro } from "@/modules/inventory/labels";
import { POS_RECEIPT_KIND_LABELS, POS_RECEIPT_STATUS_LABELS, POS_RECEIPT_STATUS_VARIANT, SHIFT_STATUS_LABELS } from "@/modules/pos/labels";
import { getShift } from "@/modules/pos/service";
import { hasPermission } from "@/server/authz/guard";
import { NotFoundError } from "@/server/errors";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Tagesabschluss" };

export default async function ShiftPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "pos.read")) return <Forbidden />;
  const { id } = await params;
  const s = await getShift(ctx, id).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const r = s.report;
  const rows: [string, string, boolean?][] = [
    ["Verkaufsbons", String(r.receipts)],
    ["Abgebrochene Bons", String(r.voided)],
    ["Umsatz brutto", fmtEuro(r.salesGross), true],
    ["davon Artikel", fmtEuro(r.byKind.products)],
    ["davon Kundenaufträge", fmtEuro(r.byKind.orderPayments)],
    ["davon Erstattungen", fmtEuro(r.byKind.refunds)],
    ["Bar", fmtEuro(r.byMethod.cash)],
    ["Karte", fmtEuro(r.byMethod.card)],
    ["Wechselgeld (Anfang)", fmtEuro(r.openingFloat)],
    ["Einlagen", fmtEuro(r.cashIn)],
    ["Entnahmen", fmtEuro(r.cashOut)],
    ["Soll-Bestand Bargeld", fmtEuro(s.expectedCash), true],
  ];
  if (s.countedCash !== null) rows.push(["Gezählt", fmtEuro(s.countedCash), true], ["Differenz", fmtEuro(s.difference ?? "0"), true]);
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href="/pos/shifts" className="hover:underline">← Tagesabschlüsse</Link>}
        title={`${s.status === "CLOSED" ? "Z-Bon" : "X-Bon"} Kasse ${s.register.code} · Schicht ${s.number}`}
        description={`${s.register.storeName} · geöffnet ${formatDateTime(s.openedAt)} von ${s.openedByName}${s.closedAt ? ` · abgeschlossen ${formatDateTime(s.closedAt)} von ${s.closedByName}` : ""}`}
        actions={
          <div className="flex items-center gap-2">
            <Badge variant={s.status === "OPEN" ? "accent" : "neutral"}>{SHIFT_STATUS_LABELS[s.status]}</Badge>
            <Button variant="outline" asChild><Link href={`/api/v1/pos/shifts/${s.id}/pdf`} target="_blank" prefetch={false}>{s.status === "CLOSED" ? "Z-Bon drucken" : "X-Bon drucken"}</Link></Button>
          </div>
        }
      />
      <PosTabs current="/pos/shifts" />
      {r.tseFailures > 0 && <Alert variant="danger">{r.tseFailures} Bons ohne TSE-Signatur (Ausfall). Ausfälle dokumentieren und bei längerem Ausfall dem Finanzamt melden.</Alert>}
      {s.closeNote && <Alert variant="info" title="Bemerkung">{s.closeNote}</Alert>}
      <div className={s.status === "OPEN" && hasPermission(ctx, "pos.sell") ? "grid gap-5 lg:grid-cols-[minmax(0,1fr)_24rem]" : ""}>
        <Card>
          <CardHeader><CardTitle>Summen</CardTitle></CardHeader>
          <CardContent>
            <dl className="grid max-w-md grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-1 text-sm">
              {rows.map(([k, v, bold]) => (
                <div key={k} className="contents"><dt className={bold ? "font-medium" : "text-muted-foreground"}>{k}</dt><dd className={`text-right tabular-nums ${bold ? "font-medium" : ""}`}>{v}</dd></div>
              ))}
            </dl>
            {r.taxGroups.length > 0 && (
              <ul className="mt-3 text-xs text-muted-foreground">
                {r.taxGroups.map((g) => <li key={g.ratePercent}>{Number(g.ratePercent).toLocaleString("de-DE")} % USt: brutto {fmtEuro(g.gross)}, netto {fmtEuro(g.net)}, Steuer {fmtEuro(g.tax)}</li>)}
              </ul>
            )}
          </CardContent>
        </Card>
        {s.status === "OPEN" && hasPermission(ctx, "pos.sell") && (
          <Card className="h-fit">
            <CardHeader><CardTitle>Tagesabschluss</CardTitle></CardHeader>
            <CardContent><CloseShiftForm shiftId={s.id} expectedCash={s.expectedCash} /></CardContent>
          </Card>
        )}
      </div>
      <Card>
        <CardHeader><CardTitle>Belege ({s.receipts.length})</CardTitle></CardHeader>
        <Table>
          <THead><tr><TH>Bon</TH><TH>Zeit</TH><TH>Art</TH><TH className="text-right">Betrag</TH><TH>Status</TH></tr></THead>
          <TBody>
            {s.receipts.map((b) => (
              <TR key={b.id}>
                <TD><Link className="font-mono hover:underline" href={`/pos/receipts/${b.id}`}>{b.number}</Link></TD>
                <TD className="text-xs">{formatDateTime(b.completedAt ?? b.createdAt)}</TD>
                <TD className="text-xs">{POS_RECEIPT_KIND_LABELS[b.kind]}</TD>
                <TD className="text-right tabular-nums">{fmtEuro(b.total)}</TD>
                <TD><Badge variant={POS_RECEIPT_STATUS_VARIANT[b.status]}>{POS_RECEIPT_STATUS_LABELS[b.status]}</Badge></TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Card>
    </div>
  );
}
