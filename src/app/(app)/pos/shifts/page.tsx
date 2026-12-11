import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { PosTabs } from "@/components/pos/nav";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";
import { fmtEuro } from "@/modules/inventory/labels";
import { SHIFT_STATUS_LABELS } from "@/modules/pos/labels";
import { listShifts } from "@/modules/pos/service";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Tagesabschlüsse" };

export default async function ShiftsPage() {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "pos.read")) return <Forbidden />;
  const shifts = await listShifts(ctx);
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Kasse" title="Tagesabschlüsse" description="Schichten je Kasse mit Z-Bon, Soll- und Ist-Bargeld und Differenz." />
      <PosTabs current="/pos/shifts" />
      <Card>
        <CardHeader><CardTitle>Schichten</CardTitle></CardHeader>
        {shifts.length === 0 ? (
          <EmptyState title="Noch keine Schicht" description="Eine Schicht beginnt, wenn die Kasse mit Wechselgeld geöffnet wird." />
        ) : (
          <Table>
            <THead><tr><TH>Kasse / Z-Nr.</TH><TH>Geöffnet</TH><TH>Abgeschlossen</TH><TH className="text-right">Umsatz</TH><TH className="text-right">Differenz</TH><TH>Status</TH></tr></THead>
            <TBody>
              {shifts.map((s) => (
                <TR key={s.id}>
                  <TD><Link className="hover:underline" href={`/pos/shifts/${s.id}`}>{s.registerCode} · {s.number}</Link></TD>
                  <TD className="text-xs">{formatDateTime(s.openedAt)}<div className="text-muted-foreground">{s.openedByName}</div></TD>
                  <TD className="text-xs">{s.closedAt ? <>{formatDateTime(s.closedAt)}<div className="text-muted-foreground">{s.closedByName}</div></> : "–"}</TD>
                  <TD className="text-right tabular-nums">{s.salesGross ? fmtEuro(s.salesGross) : "–"}</TD>
                  <TD className={`text-right tabular-nums ${s.difference && Number(s.difference) !== 0 ? "text-danger" : ""}`}>{s.difference ? fmtEuro(s.difference) : "–"}</TD>
                  <TD><Badge variant={s.status === "OPEN" ? "accent" : "neutral"}>{SHIFT_STATUS_LABELS[s.status]}</Badge></TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
