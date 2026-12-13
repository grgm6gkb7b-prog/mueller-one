import type { Metadata } from "next";
import { Forbidden } from "@/components/forbidden";
import { PurchasingTabs } from "@/components/purchasing/nav";
import { PurchasingSettingsForm } from "@/components/purchasing/settings-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/feedback";
import { getPurchasingSettings } from "@/modules/purchasing/settings";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Einkaufsregeln" };

export default async function PurchasingSettingsPage() {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "purchase.read")) return <Forbidden />;
  const settings = await getPurchasingSettings(ctx);
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Procurement" title="Einkaufsregeln" description="Vorgaben für Bestellfreigaben, den Bestellvorschlag und die Rechnungsprüfung." />
      <PurchasingTabs current="/purchasing/settings" />
      <Card>
        <CardHeader>
          <CardTitle>Freigabe, Disposition und Rechnungsprüfung</CardTitle>
          <CardDescription>
            Die Freigabegrenze von 2.500 € netto ist entschieden (E12); wer freigibt, ist noch offen (vorerst Marktleitung). Alle Werte können angepasst werden. Jede Änderung wird protokolliert.
            Wer eine Bestellung zur Freigabe sendet, darf sie nicht selbst freigeben (Vier-Augen-Prinzip). Dasselbe gilt für Rechnungen mit Abweichung.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PurchasingSettingsForm initial={settings} canEdit={hasPermission(ctx, "purchase.settings")} />
        </CardContent>
      </Card>
    </div>
  );
}
