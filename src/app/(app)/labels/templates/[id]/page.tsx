import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { TemplateDesigner } from "@/components/labels/template-designer";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/feedback";
import { formatDateTime } from "@/lib/utils";
import { getTemplate } from "@/modules/labels/service";
import { hasPermission } from "@/server/authz/guard";
import { NotFoundError } from "@/server/errors";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Etikettenvorlage" };

export default async function TemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "label.print")) return <Forbidden />;
  const { id } = await params;
  let t;
  try {
    t = await getTemplate(ctx, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const canEdit = hasPermission(ctx, "label.design");
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href="/labels?view=templates" className="hover:underline">Preisschilder · Vorlagen</Link>}
        title={t.name}
        description={`Version ${t.currentVersion}. Jede gespeicherte Änderung erzeugt eine neue Version; bereits angelegte Druckaufträge behalten ihre Version.`}
      />
      <TemplateDesigner
        key={t.currentVersion}
        templateId={t.id}
        initial={{ name: t.name, description: t.description, layout: t.layout, logoDataUrl: t.logoDataUrl, currentVersion: t.currentVersion, isActive: t.isActive }}
        canEdit={canEdit}
      />
      <Card>
        <CardHeader><CardTitle>Versionen</CardTitle><CardDescription>Versionen sind unveränderlich.</CardDescription></CardHeader>
        <CardContent>
          <ol className="space-y-1 text-sm">
            {t.versions.map((v) => (
              <li key={v.version} className="flex flex-wrap gap-x-3">
                <span className="font-medium tabular-nums">v{v.version}</span>
                <span className="text-muted-foreground">{formatDateTime(v.createdAt)} · {v.createdByName}</span>
                {v.changeNote && <span>{v.changeNote}</span>}
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}
