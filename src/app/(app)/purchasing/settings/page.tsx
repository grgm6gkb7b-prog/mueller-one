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
      <PageHeader eyebrow="Procurement" title="Einkaufsregeln" description="Vorgaben für Bestellfreigaben und den Bestellvorschlag." />
      <PurchasingTabs current="/purchasing/settings" />
      <Card>
        <CardHeader>
          <CardTitle>Freigabe und Disposition</CardTitle>
          <CardDescription>
            Die Vorgaben sind vorläufig (offene Entscheidung E12) und können jederzeit angepasst werden. Jede Änderung wird protokolliert.
            Wer eine Bestellung zur Freigabe sendet, darf sie nicht selbst freigeben (Vier-Augen-Prinzip).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PurchasingSettingsForm initial={settings} canEdit={hasPermission(ctx, "purchase.settings")} />
        </CardContent>
      </Card>
    </div>
  );
}
