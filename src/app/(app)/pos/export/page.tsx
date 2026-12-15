import type { Metadata } from "next";
import { Forbidden } from "@/components/forbidden";
import { PosTabs } from "@/components/pos/nav";
import { CompanyForm, DsfinvkExportForm } from "@/components/pos/dsfinvk";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, PageHeader } from "@/components/ui/feedback";
import { getCompany } from "@/modules/pos/dsfinvk/service";
import { hasPermission } from "@/server/authz/guard";
import { db } from "@/server/db";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "DSFinV-K-Export" };

const berlinDay = (at: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);

export default async function DsfinvkPage() {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "pos.export") && !hasPermission(ctx, "pos.manage")) return <Forbidden />;
  const canExport = hasPermission(ctx, "pos.export");
  const company = await getCompany(ctx);
  const registers = (await db.cashRegister.findMany({ where: { organizationId: ctx.organizationId }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true } }));
  const today = berlinDay(new Date());
  const monthStart = `${today.slice(0, 8)}01`;
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Kasse" title="DSFinV-K-Export" description="Kassendaten im amtlichen Format (DSFinV-K 2.4) für die Betriebsprüfung oder die Kassennachschau." />
      <PosTabs current="/pos/export" />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <Card className="h-fit">
          <CardHeader><CardTitle>Export</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Das ZIP-Archiv enthält alle Tagesabschlüsse des Zeitraums mit jedem Bon, jeder Position, allen Zahlungen und den TSE-Signaturen: 20 CSV-Dateien, die Beschreibung index.xml und die DTD. Es wird dem Prüfer unverändert übergeben, zum Beispiel auf einem USB-Stick. Jeder Export wird protokolliert.
            </p>
            {canExport ? <DsfinvkExportForm registers={registers} defaultFrom={monthStart} defaultTo={today} /> : <Alert variant="info">Exportieren darf, wer die Berechtigung „Kassendaten exportieren“ hat.</Alert>}
          </CardContent>
        </Card>
        <Card className="h-fit">
          <CardHeader><CardTitle>Unternehmensdaten</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">Stehen in jedem Kassenabschluss des Exports.</p>
            <CompanyForm company={company} canEdit={hasPermission(ctx, "pos.manage")} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
