"use client";
import { Undo2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, EmptyState } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { apiCall } from "@/lib/api-client";
import { formatDateTime } from "@/lib/utils";
import { fmtMoney, fmtPercent } from "@/modules/pricing/evaluate";
import { PRICE_TYPE_LABELS } from "@/modules/pricing/schema";
import type { PriceHistoryEntry } from "@/modules/pricing/service";
import { PriceStatusBadge } from "./price-badges";

export function PriceHistory({ entries, canManage }: { entries: PriceHistoryEntry[]; canManage: boolean }) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);

  async function cancel(id: string) {
    setBusy(id);
    setError(null);
    const r = await apiCall(`/api/v1/pricing/prices/${id}/cancel`, { method: "POST" });
    setBusy(null);
    if (r.ok) router.refresh();
    else setError(r.message);
  }

  if (!entries.length) return <EmptyState title="Noch keine Preise" description="Legen Sie oben den ersten Verkaufspreis an." />;
  return (
    <div className="space-y-2">
      {error && <Alert variant="danger">{error}</Alert>}
      <Table>
        <THead>
          <tr>
            <TH>Status</TH>
            <TH>Preisliste / Art</TH>
            <TH className="text-right">Brutto</TH>
            <TH className="text-right">Spanne</TH>
            <TH>Gültigkeit</TH>
            <TH>Erfasst / Entschieden</TH>
            <TH><span className="sr-only">Aktionen</span></TH>
          </tr>
        </THead>
        <TBody>
          {entries.map((e) => (
            <TR key={e.id}>
              <TD><PriceStatusBadge status={e.status} phase={e.phase} /></TD>
              <TD>
                <div>{e.priceListName}</div>
                <div className="text-xs text-muted-foreground">{e.type === "PROMOTION" ? <Badge variant="accent">{PRICE_TYPE_LABELS.PROMOTION}</Badge> : PRICE_TYPE_LABELS.REGULAR}</div>
              </TD>
              <TD className="text-right tabular-nums">
                <div className="font-medium">{fmtMoney(e.grossPrice)}</div>
                {e.previousGrossPrice && <div className="text-xs text-muted-foreground">vorher {fmtMoney(e.previousGrossPrice)}</div>}
              </TD>
              <TD className="text-right tabular-nums">{fmtPercent(e.marginPercent)}</TD>
              <TD className="text-xs">
                <div>ab {formatDateTime(e.effectiveFrom ?? e.validFrom)}</div>
                {e.validTo && <div>bis {formatDateTime(e.validTo)}</div>}
              </TD>
              <TD className="text-xs">
                <div>{e.createdByName}, {formatDateTime(e.createdAt)}</div>
                {e.reason && <div className="text-muted-foreground">„{e.reason}“</div>}
                {e.approval?.decidedByName && (
                  <div className="text-muted-foreground">
                    {e.approval.status === "APPROVED" ? "Freigegeben" : "Abgelehnt"} von {e.approval.decidedByName}
                    {e.approval.comment ? `: „${e.approval.comment}“` : ""}
                  </div>
                )}
                {e.warnings.filter((w) => w.severity !== "info").map((w) => (
                  <div key={w.code} className={w.severity === "error" ? "text-danger" : "text-warning"}>{w.message}</div>
                ))}
              </TD>
              <TD className="text-right">
                {e.status === "PENDING_APPROVAL" && (
                  <Button variant="link" size="sm" asChild>
                    <Link href="/pricing/approvals">Zur Freigabe</Link>
                  </Button>
                )}
                {canManage && (e.phase === "PENDING" || e.phase === "SCHEDULED") && (
                  <Button variant="ghost" size="sm" onClick={() => cancel(e.id)} disabled={busy === e.id}>
                    <Undo2 /> Zurückziehen
                  </Button>
                )}
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </div>
  );
}
