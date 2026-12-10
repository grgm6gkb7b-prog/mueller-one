import type { Metadata } from "next";
import { Forbidden } from "@/components/forbidden";
import { InventorySettingsForm, LocationToggle, StructureForm } from "@/components/inventory/actions";
import { InventoryTabs } from "@/components/inventory/nav";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { getInventorySettings, getStructure, loadLocationOptions } from "@/modules/inventory/settings";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Lagerstruktur und Bestandsregeln" };

export default async function InventorySettingsPage() {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "inventory.read")) return <Forbidden />;
  const canEdit = hasPermission(ctx, "inventory.settings");
  const [settings, structure, locations] = await Promise.all([getInventorySettings(ctx), getStructure(ctx), loadLocationOptions(ctx.organizationId)]);
  const stores = structure.stores.map((s) => ({ id: s.id, label: `${s.code} ${s.name}` }));
  const warehouses = structure.stores.flatMap((s) => s.warehouses.map((w) => ({ id: w.id, label: `${s.code} · ${w.code} ${w.name}` })));
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Inventory Management" title="Lagerstruktur und Bestandsregeln" description="Markt → Lager → Lagerplatz. Bestände werden je Lagerplatz geführt." />
      <InventoryTabs current="/inventory/settings" />
      <Card>
        <CardHeader><CardTitle>Bestandsregeln</CardTitle><CardDescription>Änderungen werden protokolliert.</CardDescription></CardHeader>
        <CardContent><InventorySettingsForm initial={settings} locations={locations.map((l) => ({ id: l.id, label: l.label }))} readOnly={!canEdit} /></CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Lagerstruktur</CardTitle></CardHeader>
        {canEdit && <CardContent className="border-b"><StructureForm stores={stores} warehouses={warehouses} /></CardContent>}
        {structure.stores.length === 0 ? (
          <EmptyState title="Noch kein Markt angelegt" />
        ) : (
          <Table>
            <THead><tr><TH>Markt</TH><TH>Lager</TH><TH>Lagerplatz</TH><TH>Zone</TH><TH className="text-right">Artikel mit Bestand</TH><TH>Status</TH></tr></THead>
            <TBody>
              {structure.stores.flatMap((s) =>
                s.warehouses.length === 0
                  ? [<TR key={s.id}><TD>{s.code} {s.name}</TD><TD colSpan={5} className="text-muted-foreground">Noch kein Lager</TD></TR>]
                  : s.warehouses.flatMap((w) =>
                      w.locations.length === 0
                        ? [<TR key={w.id}><TD>{s.code}</TD><TD>{w.code} {w.name}</TD><TD colSpan={4} className="text-muted-foreground">Noch kein Lagerplatz</TD></TR>]
                        : w.locations.map((l) => (
                            <TR key={l.id}>
                              <TD>{s.code}</TD>
                              <TD>{w.code} {w.name}</TD>
                              <TD className="font-mono text-xs">{l.code}</TD>
                              <TD>{l.zone ?? "–"}</TD>
                              <TD className="text-right tabular-nums">{l.stockLines}</TD>
                              <TD>{canEdit ? <LocationToggle id={l.id} isActive={l.isActive} zone={l.zone} description={l.description} /> : <Badge variant={l.isActive ? "success" : "outline"}>{l.isActive ? "aktiv" : "deaktiviert"}</Badge>}</TD>
                            </TR>
                          )),
                    ),
              )}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
