import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { PosTabs } from "@/components/pos/nav";
import { CashMovementDialog, OpenShiftForm, PosTerminal } from "@/components/pos/terminal";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, EmptyState, PageHeader } from "@/components/ui/feedback";
import { formatDateTime } from "@/lib/utils";
import { fmtEuro } from "@/modules/inventory/labels";
import { getTerminal, listRegisters } from "@/modules/pos/service";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Kasse" };

export default async function PosPage({ searchParams }: { searchParams: Promise<{ register?: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "pos.read")) return <Forbidden />;
  const sp = await searchParams;
  const registers = (await listRegisters(ctx)).filter((r) => r.isActive);
  const canSell = hasPermission(ctx, "pos.sell");
  if (!registers.length) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Kasse" title="Kasse" />
        <PosTabs current="/pos" />
        <EmptyState title="Noch keine Kasse angelegt" description="Die Marktleitung legt Kassen unter „Kassen“ an." action={hasPermission(ctx, "pos.manage") ? <Button asChild variant="accent"><Link href="/pos/registers">Kasse anlegen</Link></Button> : undefined} />
      </div>
    );
  }
  const selected = registers.find((r) => r.id === sp.register) ?? registers.find((r) => r.openShift) ?? registers[0];
  const t = await getTerminal(ctx, selected.id);
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Kasse"
        title={`Kasse ${t.register.code} · ${t.register.name}`}
        description={t.shift ? `Geöffnet ${formatDateTime(t.shift.openedAt)} von ${t.shift.openedByName} · Schicht ${t.shift.number}` : `Markt ${t.register.store.name} · geschlossen`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {registers.length > 1 && (
              <nav aria-label="Kasse wählen" className="flex gap-1">
                {registers.map((r) => (
                  <Button key={r.id} size="sm" variant={r.id === selected.id ? "default" : "outline"} asChild>
                    <Link href={`/pos?register=${r.id}`}>{r.code}{r.openShift ? "" : " (zu)"}</Link>
                  </Button>
                ))}
              </nav>
            )}
            {t.shift && canSell && <CashMovementDialog registerId={t.register.id} />}
            {t.shift && <Button variant="outline" asChild><Link href={`/pos/shifts/${t.shift.id}`}>Tagesabschluss</Link></Button>}
          </div>
        }
      />
      <PosTabs current="/pos" />
      {!t.shift ? (
        <Card>
          <CardHeader><CardTitle>Kasse öffnen</CardTitle></CardHeader>
          <CardContent>{canSell ? <OpenShiftForm registerId={t.register.id} code={t.register.code} /> : <Alert variant="info">Die Kasse ist geschlossen.</Alert>}</CardContent>
        </Card>
      ) : (
        <>
          <PosTerminal registerId={t.register.id} initialReceipt={t.receipt} canSell={canSell} />
          <p className="text-sm text-muted-foreground">
            Heute in dieser Schicht: {t.shift.report.receipts} Bons, Umsatz {fmtEuro(t.shift.report.salesGross)} · Bargeld laut Belegen {fmtEuro(t.shift.report.expectedCash)}
          </p>
        </>
      )}
    </div>
  );
}
