import type { Metadata } from "next";
import { AssortmentSettingsForm } from "@/components/assortment/forms";
import { AssortmentTabs } from "@/components/assortment/nav";
import { Forbidden } from "@/components/forbidden";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/feedback";
import { getAssortmentSettings } from "@/modules/assortment/service";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Vorgaben der Sortimentsanalyse" };

export default async function AssortmentSettingsPage() {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "assortment.read")) return <Forbidden />;
  const settings = await getAssortmentSettings(ctx);
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Assortment Management" title="Vorgaben der Sortimentsanalyse" description="Zeitraum und Grenzen für ABC, XYZ und Langsamdreher." />
      <AssortmentTabs current="/assortment/settings" />
      <Card>
        <CardHeader>
          <CardTitle>Zeitraum und Grenzen</CardTitle>
          <CardDescription>
            ABC: Artikel nach Umsatz absteigend; bis zur A-Grenze des kumulierten Umsatzes A, bis zur B-Grenze B, Rest C. XYZ: Variationskoeffizient
            (Standardabweichung durch Mittelwert) des Absatzes je Periode zu 30 Tagen. Jede Änderung wird protokolliert.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AssortmentSettingsForm initial={settings} canEdit={hasPermission(ctx, "assortment.manage")} />
        </CardContent>
      </Card>
    </div>
  );
}
