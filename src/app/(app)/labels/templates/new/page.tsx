import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { TemplateDesigner } from "@/components/labels/template-designer";
import { PageHeader } from "@/components/ui/feedback";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Neue Etikettenvorlage" };

export default async function NewTemplatePage() {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "label.design")) return <Forbidden />;
  return (
    <div className="space-y-5">
      <PageHeader eyebrow={<Link href="/labels?view=templates" className="hover:underline">Preisschilder · Vorlagen</Link>} title="Neue Etikettenvorlage" description="Format, Inhalte und Schriftgrößen festlegen. Die Vorschau entspricht dem späteren PDF." />
      <TemplateDesigner canEdit />
    </div>
  );
}
