import type { Metadata } from "next";
import { Forbidden } from "@/components/forbidden";
import { PosTabs } from "@/components/pos/nav";
import { RegisterActiveToggle, RegisterCreateForm } from "@/components/pos/terminal";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { listRegisters } from "@/modules/pos/service";
import { hasPermission } from "@/server/authz/guard";
import { db } from "@/server/db";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Kassen" };

export default async function RegistersPage() {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "pos.read")) return <Forbidden />;
  const canManage = hasPermission(ctx, "pos.manage");
  const registers = await listRegisters(ctx);
  const stores = canManage
    ? (await db.store.findMany({ where: { organizationId: ctx.organizationId, isActive: true }, orderBy: { code: "asc" }, include: { warehouses: { where: { isActive: true }, include: { locations: { where: { isActive: true }, orderBy: { code: "asc" } } } } } })).map((s) => ({ id: s.id, code: s.code, name: s.name, locations: s.warehouses.flatMap((w) => w.locations.map((l) => ({ id: l.id, code: l.code }))) }))
    : [];
  const simulation = (process.env.TSE_PROVIDER ?? "simulation").toLowerCase() !== "fiskaly";
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Kasse" title="Kassen" description="Kassen je Markt. Jede Kasse ist ein eigener Client der TSE." />
      <PosTabs current="/pos/registers" />
      {simulation ? (
        <Alert variant="warning" title="TSE-Simulation aktiv">Bons sind Trainingsbelege und im Laden nicht gültig. Für den Echtbetrieb eine Cloud-TSE (fiskaly) einrichten: TSE_PROVIDER=fiskaly, FISKALY_API_KEY, FISKALY_API_SECRET und FISKALY_TSS_ID setzen, jede Kasse mit ihrer TSE-Client-ID bei fiskaly anlegen und die Kassen über ELSTER beim Finanzamt melden.</Alert>
      ) : (
        <Alert variant="info" title="Cloud-TSE fiskaly aktiv">Jede Kasse muss bei fiskaly als Client mit der unten angezeigten TSE-Client-ID angelegt sein.</Alert>
      )}
      <div className={canManage ? "grid gap-5 lg:grid-cols-[1fr_24rem]" : ""}>
        <Card>
          <CardHeader><CardTitle>Kassen</CardTitle></CardHeader>
          {registers.length === 0 ? (
            <EmptyState title="Noch keine Kasse" />
          ) : (
            <Table>
              <THead><tr><TH>Kasse</TH><TH>Markt</TH><TH>Lagerplatz</TH><TH>TSE-Client-ID</TH><TH>Status</TH>{canManage && <TH><span className="sr-only">Aktionen</span></TH>}</tr></THead>
              <TBody>
                {registers.map((r) => (
                  <TR key={r.id}>
                    <TD><span className="font-medium">{r.code}</span> · {r.name}</TD>
                    <TD className="text-xs">{r.store.code} · {r.store.name}</TD>
                    <TD className="font-mono text-xs">{r.location?.code ?? "–"}</TD>
                    <TD className="font-mono text-xs break-all">{r.tseClientId}</TD>
                    <TD>{!r.isActive ? <Badge variant="neutral">deaktiviert</Badge> : r.openShift ? <Badge variant="success">geöffnet</Badge> : <Badge variant="outline">geschlossen</Badge>}</TD>
                    {canManage && <TD className="text-right"><RegisterActiveToggle id={r.id} name={r.name} locationId={r.location?.id ?? null} isActive={r.isActive} /></TD>}
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
        {canManage && (
          <Card className="h-fit">
            <CardHeader><CardTitle>Kasse anlegen</CardTitle></CardHeader>
            <CardContent>{stores.length ? <RegisterCreateForm stores={stores} /> : <Alert variant="info">Zuerst einen Markt anlegen.</Alert>}</CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
