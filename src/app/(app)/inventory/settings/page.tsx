import type { Metadata } from "next";
import { Forbidden } from "@/components/forbidden";
import { InventorySettingsForm, LocationToggle, StructureForm } from "@/components/inventory/actions";
import { InventoryTabs } from "@/components/inventory/nav";
import { LocationSeriesDialog, StoreEditDialog, WarehouseEditDialog } from "@/components/inventory/structure-forms";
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
        <CardHeader><CardTitle>Lagerstruktur</CardTitle><CardDescription>Kürzel und Lagerplatznummern bleiben unverändert, weil sie auf Belegen und Etiketten stehen. Deaktivieren ist nur ohne Bestand und offene Vorgänge möglich.</CardDescription></CardHeader>
        {canEdit && <CardContent className="border-b"><StructureForm stores={stores} warehouses={warehouses} /></CardContent>}
        {structure.stores.length === 0 ? (
          <EmptyState title="Noch kein Markt angelegt" />
        ) : (
          <CardContent className="space-y-6 pt-5">
            {structure.stores.map((s) => (
              <section key={s.id} aria-labelledby={`store-${s.id}`} className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 id={`store-${s.id}`} className="font-semibold"><span className="font-mono text-sm">{s.code}</span> {s.name}</h3>
                  <Badge variant={s.isActive ? "success" : "outline"}>{s.isActive ? "aktiv" : "deaktiviert"}</Badge>
                  <span className="text-sm text-muted-foreground">{[s.street, [s.postalCode, s.city].filter(Boolean).join(" "), s.country].filter(Boolean).join(", ") || "Keine Anschrift hinterlegt"}</span>
                  {canEdit && <span className="ml-auto"><StoreEditDialog id={s.id} code={s.code} initial={{ name: s.name, street: s.street, postalCode: s.postalCode, city: s.city, country: s.country, isActive: s.isActive }} /></span>}
                </div>
                {s.warehouses.length === 0 && <p className="text-sm text-muted-foreground">Noch kein Lager.</p>}
                {s.warehouses.map((w) => (
                  <div key={w.id} className="rounded-md border">
                    <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                      <span className="font-medium"><span className="font-mono text-xs">{w.code}</span> {w.name}</span>
                      <Badge variant={w.isActive ? "success" : "outline"}>{w.isActive ? "aktiv" : "deaktiviert"}</Badge>
                      {canEdit && (
                        <span className="ml-auto flex gap-1">
                          {w.isActive && s.isActive && <LocationSeriesDialog warehouseId={w.id} label={`${s.code} · ${w.code}`} />}
                          <WarehouseEditDialog id={w.id} label={`${s.code} · ${w.code}`} initial={{ name: w.name, isActive: w.isActive }} />
                        </span>
                      )}
                    </div>
                    {w.locations.length === 0 ? (
                      <p className="border-t px-3 py-2 text-sm text-muted-foreground">Noch kein Lagerplatz.</p>
                    ) : (
                      <details open={w.locations.length <= 30} className="border-t">
                        <summary className="cursor-pointer px-3 py-2 text-sm text-muted-foreground">{w.locations.length} {w.locations.length === 1 ? "Lagerplatz" : "Lagerplätze"} ({w.locations.filter((l) => l.isActive).length} aktiv)</summary>
                        <Table scrollLabel={`Lagerplätze ${s.code} · ${w.code}`}>
                          <THead><tr><TH>Lagerplatz</TH><TH>Zone</TH><TH className="text-right">Artikel mit Bestand</TH><TH>Status</TH></tr></THead>
                          <TBody>
                            {w.locations.map((l) => (
                              <TR key={l.id}>
                                <TD className="font-mono text-xs">{l.code}</TD>
                                <TD>{l.zone ?? "–"}</TD>
                                <TD className="text-right tabular-nums">{l.stockLines}</TD>
                                <TD>{canEdit ? <LocationToggle id={l.id} code={l.code} isActive={l.isActive} zone={l.zone} description={l.description} /> : <Badge variant={l.isActive ? "success" : "outline"}>{l.isActive ? "aktiv" : "deaktiviert"}</Badge>}</TD>
                              </TR>
                            ))}
                          </TBody>
                        </Table>
                      </details>
                    )}
                  </div>
                ))}
              </section>
            ))}
          </CardContent>
        )}
      </Card>
    </div>
  );
}
