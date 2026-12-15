import { FilePlus2, Layers } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { NewJobDialog } from "@/components/labels/job-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn, formatDateTime } from "@/lib/utils";
import { fmtIsoDate, JOB_SOURCE_LABELS, JOB_STATUS_LABELS, JOB_STATUS_VARIANT } from "@/modules/labels/schema";
import { listJobs, listTemplates } from "@/modules/labels/service";
import { loadPriceLists, loadSettings } from "@/modules/pricing/data";
import { loadLookups } from "@/modules/products/service";
import { hasPermission } from "@/server/authz/guard";
import { db } from "@/server/db";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Preisschilder" };

const VIEWS = [
  { key: "open", label: "Druckwarteschlange" },
  { key: "done", label: "Erledigt" },
  { key: "templates", label: "Vorlagen" },
];

export default async function LabelsPage({ searchParams }: { searchParams: Promise<{ view?: string; product?: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "label.print")) return <Forbidden />;
  const { view = "open", product } = await searchParams;
  const canDesign = hasPermission(ctx, "label.design");

  const [templates, { lists }, settings, lookups] = await Promise.all([
    listTemplates(ctx),
    loadPriceLists(ctx.organizationId),
    loadSettings(ctx.organizationId),
    hasPermission(ctx, "product.read") ? loadLookups(ctx.organizationId) : Promise.resolve({ categories: [] as { id: string; label: string }[] }),
  ]);
  const jobs = view === "templates" ? [] : await listJobs(ctx, { status: view === "done" ? "DONE" : "OPEN" });
  const pre = product && /^[0-9a-f-]{36}$/i.test(product)
    ? await db.product.findFirst({ where: { id: product, organizationId: ctx.organizationId }, select: { id: true, articleNumber: true, name: true } })
    : null;
  const activeTemplates = templates.filter((t) => t.isActive);
  const overdue = jobs.filter((j) => j.overdue).length;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Preisschilder"
        title="Preisschilder und Etiketten"
        description="Druckaufträge für Regaletiketten. Bei jeder freigegebenen Preisänderung wird automatisch ein Auftrag zum Gültigkeitstag angelegt. Nach dem Anbringen am Regal bitte die Auszeichnung bestätigen."
        actions={
          <div className="flex flex-wrap gap-2">
            {canDesign && (
              <Button asChild variant="outline"><Link href="/labels/templates/new"><FilePlus2 /> Neue Vorlage</Link></Button>
            )}
            <NewJobDialog
              key={pre?.id ?? "none"}
              templates={activeTemplates.map((t) => ({ id: t.id, label: `${t.name} (${t.format})` }))}
              priceLists={lists.map((l) => ({ id: l.id, label: l.name }))}
              categories={lookups.categories.map((c) => ({ id: c.id, label: c.label }))}
              defaultTemplateId={activeTemplates.some((t) => t.id === settings.defaultLabelTemplateId) ? settings.defaultLabelTemplateId : null}
              preselected={pre}
            />
          </div>
        }
      />
      <nav className="flex flex-wrap gap-2" aria-label="Ansicht">
        {VIEWS.map((t) => (
          <Link
            key={t.key}
            href={t.key === "open" ? "/labels" : `/labels?view=${t.key}`}
            aria-current={view === t.key ? "page" : undefined}
            className={cn("rounded-full border px-3 py-1 text-sm", view === t.key ? "border-accent bg-accent-soft font-medium text-foreground" : "bg-card hover:bg-muted")}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {view === "templates" ? (
        <Card>
          {templates.length === 0 ? (
            <EmptyState title="Keine Vorlagen" description="Legen Sie eine Vorlage an, um Etiketten zu drucken." />
          ) : (
            <Table>
              <THead>
                <TR><TH>Vorlage</TH><TH>Format</TH><TH>Version</TH><TH>Status</TH><TH>Geändert</TH></TR>
              </THead>
              <TBody>
                {templates.map((t) => (
                  <TR key={t.id}>
                    <TD>
                      <Link className="font-medium hover:underline" href={`/labels/templates/${t.id}`}>{t.name}</Link>
                      {t.id === settings.defaultLabelTemplateId && <Badge variant="accent" className="ml-2">Standard</Badge>}
                      {t.description && <p className="text-xs text-muted-foreground">{t.description}</p>}
                    </TD>
                    <TD className="text-sm">{t.format}</TD>
                    <TD className="tabular-nums">v{t.currentVersion}</TD>
                    <TD>{t.isActive ? <Badge variant="success">Aktiv</Badge> : <Badge variant="outline">Inaktiv</Badge>}</TD>
                    <TD className="text-sm text-muted-foreground">{formatDateTime(t.updatedAt)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
      ) : (
        <>
          {overdue > 0 && (
            <p className="text-sm font-medium text-danger" role="status">{overdue} Auftrag/Aufträge überfällig: Der Preis gilt bereits, die Schilder sind aber noch nicht bestätigt.</p>
          )}
          <Card>
            {jobs.length === 0 ? (
              <EmptyState icon={<Layers className="size-6" />} title={view === "done" ? "Keine erledigten Aufträge" : "Keine offenen Druckaufträge"} description={view === "done" ? undefined : "Neue Aufträge entstehen automatisch bei Preisänderungen oder über „Neuer Druckauftrag“."} />
            ) : (
              <Table>
                <THead>
                  <TR><TH>Auftrag</TH><TH>Fällig am</TH><TH>Status</TH><TH className="text-right">Etiketten</TH><TH>Vorlage / Preisliste</TH><TH>Angelegt</TH></TR>
                </THead>
                <TBody>
                  {jobs.map((j) => (
                    <TR key={j.id}>
                      <TD>
                        <Link className="font-medium hover:underline" href={`/labels/jobs/${j.id}`}>{j.title}</Link>
                        <p className="text-xs text-muted-foreground">{JOB_SOURCE_LABELS[j.source] ?? j.source}</p>
                      </TD>
                      <TD className={cn("tabular-nums", j.overdue && "font-semibold text-danger")}>{fmtIsoDate(j.dueDate)}{j.overdue && " (überfällig)"}</TD>
                      <TD><Badge variant={JOB_STATUS_VARIANT[j.status]}>{JOB_STATUS_LABELS[j.status as keyof typeof JOB_STATUS_LABELS]}</Badge></TD>
                      <TD className="text-right tabular-nums">{j.labelCount} <span className="text-xs text-muted-foreground">({j.itemCount} Art.)</span></TD>
                      <TD className="text-sm">{j.templateName} v{j.templateVersion}<p className="text-xs text-muted-foreground">{j.priceListName}</p></TD>
                      <TD className="text-sm text-muted-foreground">{formatDateTime(j.createdAt)}<p className="text-xs">{j.createdByName}</p></TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
