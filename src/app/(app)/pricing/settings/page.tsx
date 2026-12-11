import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { PosExportActions, PricingSettingsForm } from "@/components/pricing/settings-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";
import { listTemplates } from "@/modules/labels/service";
import { fmtMoney } from "@/modules/pricing/evaluate";
import { listPosQueue } from "@/modules/pricing/pos";
import { getPricingSettings } from "@/modules/pricing/service";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Preisregeln und Kassenübergabe" };

export default async function PricingSettingsPage() {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "price.read")) return <Forbidden />;
  const canEdit = hasPermission(ctx, "price.settings");
  const [settings, queue, templates] = await Promise.all([
    getPricingSettings(ctx),
    listPosQueue(ctx),
    hasPermission(ctx, "label.print") ? listTemplates(ctx) : Promise.resolve([]),
  ]);

  return (
    <div className="space-y-5">
      <PageHeader eyebrow={<Link href="/pricing" className="hover:underline">Pricing</Link>} title="Preisregeln und Kassenübergabe" description="Vorgaben für Kalkulation, Freigaben und Preisschilder sowie die Übergabe geänderter Preise an die Kasse." />
      <Card>
        <CardHeader>
          <CardTitle>Preisregeln</CardTitle>
          <CardDescription>Die Vorgaben sind vorläufig (offene Entscheidung E6) und können jederzeit angepasst werden. Jede Änderung wird protokolliert.</CardDescription>
        </CardHeader>
        <CardContent>
          <PricingSettingsForm initial={settings} templates={templates.map((t) => ({ id: t.id, name: t.name }))} canEdit={canEdit} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Kassenübergabe</CardTitle>
          <CardDescription>
            Die eigene MÜLLER-ONE-Kasse (Entscheidung E1) liest die gültigen Preise direkt und braucht keine Übergabe. Für Fremdsysteme werden wirksam gewordene Preise weiterhin als CSV-Datei bereitgestellt
            (<Badge variant="outline">Testadapter</Badge>). Jede Änderung wird genau einmal exportiert. Preiswechsel werden automatisch jede Minute verarbeitet.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <PosExportActions pending={queue.pending} canExport={canEdit} />
          {queue.items.length === 0 ? (
            <EmptyState title="Keine offenen Preisänderungen für die Kasse" />
          ) : (
            <Table>
              <THead>
                <tr><TH>Ereignis</TH><TH>Artikel</TH><TH className="text-right">Kassenpreis</TH><TH>Gültig ab</TH></tr>
              </THead>
              <TBody>
                {queue.items.map((i) => {
                  const p = i.payload as { event: string; articleNumber: string; name: string; grossPrice: string | null; isPromotion: boolean; validFrom: string; priceList: string };
                  return (
                    <TR key={i.id}>
                      <TD>{p.event === "START" ? "Neuer Preis" : "Ende befristeter Preis"}{p.isPromotion && <Badge variant="accent" className="ml-1.5">Aktion</Badge>}</TD>
                      <TD><span className="font-mono text-xs">{p.articleNumber}</span> {p.name}</TD>
                      <TD className="text-right tabular-nums">{p.grossPrice ? fmtMoney(p.grossPrice) : "kein Preis"}</TD>
                      <TD>{formatDateTime(p.validFrom)}</TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          )}
          {queue.batches.length > 0 && (
            <div className="text-sm">
              <p className="font-medium">Letzte Exporte</p>
              <ul className="mt-1 space-y-1">
                {queue.batches.map((b) => (
                  <li key={b.id}>
                    {formatDateTime(b.exportedAt)} · {b.count} Änderung(en){canEdit && (<> · <a className="text-accent underline" href={`/api/v1/pricing/pos-export/${b.id}`}>erneut herunterladen</a></>)}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
