import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { AddItemsForm, JobActions, RemoveItemButton } from "@/components/labels/job-actions";
import { LabelPreview } from "@/components/labels/label-preview";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";
import { fmtIsoDate, JOB_PURPOSE_LABELS, JOB_SOURCE_LABELS, JOB_STATUS_LABELS, JOB_STATUS_VARIANT } from "@/modules/labels/schema";
import { getJob } from "@/modules/labels/service";
import { fmtMoney } from "@/modules/pricing/evaluate";
import { hasPermission } from "@/server/authz/guard";
import { NotFoundError } from "@/server/errors";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Druckauftrag" };

export default async function JobPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ skipped?: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "label.print")) return <Forbidden />;
  const { id } = await params;
  const { skipped } = await searchParams;
  let job;
  try {
    job = await getJob(ctx, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const editable = job.status === "OPEN";
  const previews = job.items.slice(0, 6);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href="/labels" className="hover:underline">Preisschilder</Link>}
        title={job.title}
        description={`${JOB_SOURCE_LABELS[job.source] ?? job.source} · Vorlage ${job.templateName} v${job.templateVersion} · ${job.priceListName}`}
      />
      {skipped && (
        <Alert variant="warning" title="Nicht alle Artikel übernommen">Ohne gültigen Verkaufspreis (Artikelnummern): {skipped.split(",").join(", ")}</Alert>
      )}
      {job.overdue && (
        <Alert variant="danger" title="Überfällig">Der Preis gilt seit {fmtIsoDate(job.dueDate)}. Bitte Schilder drucken, anbringen und bestätigen.</Alert>
      )}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card>
          <CardHeader>
            <CardTitle>Etiketten ({job.labelCount})</CardTitle>
            <CardDescription>Inhalt wie beim Anlegen des Auftrags festgehalten (Preis zum Gültigkeitstag).</CardDescription>
          </CardHeader>
          <Table>
            <THead>
              <TR><TH>Artikel</TH><TH>Anlass</TH><TH className="text-right">Preis</TH><TH className="text-right">Anzahl</TH>{editable && <TH><span className="sr-only">Aktion</span></TH>}</TR>
            </THead>
            <TBody>
              {job.items.map((i) => (
                <TR key={i.id}>
                  <TD>
                    <Link className="hover:underline" href={`/pricing/${i.productId}`}><span className="font-mono text-xs">{i.data.articleNumber}</span> {i.data.name}</Link>
                    {i.data.basePriceText && <p className="text-xs text-muted-foreground">{i.data.basePriceText}</p>}
                  </TD>
                  <TD className="text-sm">
                    {JOB_PURPOSE_LABELS[i.purpose] ?? i.purpose}
                    {i.data.isPromotion && <Badge variant="danger" className="ml-2">Aktion</Badge>}
                  </TD>
                  <TD className="text-right font-semibold tabular-nums">{fmtMoney(i.data.grossPrice)}</TD>
                  <TD className="text-right tabular-nums">{i.quantity}</TD>
                  {editable && <TD className="text-right"><RemoveItemButton jobId={job.id} itemId={i.id} label={i.data.name} /></TD>}
                </TR>
              ))}
            </TBody>
          </Table>
          {editable && (
            <CardContent className="border-t pt-4">
              <h3 className="mb-2 text-sm font-medium">Artikel hinzufügen</h3>
              <AddItemsForm jobId={job.id} />
            </CardContent>
          )}
        </Card>
        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>Status</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              <Badge variant={JOB_STATUS_VARIANT[job.status]}>{JOB_STATUS_LABELS[job.status as keyof typeof JOB_STATUS_LABELS]}</Badge>
              <dl className="space-y-1">
                <div><dt className="inline text-muted-foreground">Fällig am: </dt><dd className="inline">{fmtIsoDate(job.dueDate)}</dd></div>
                <div><dt className="inline text-muted-foreground">Angelegt: </dt><dd className="inline">{formatDateTime(job.createdAt)} ({job.createdByName})</dd></div>
                {job.printedAt && <div><dt className="inline text-muted-foreground">Zuletzt gedruckt: </dt><dd className="inline">{formatDateTime(job.printedAt)} ({job.printedByName}), {job.printCount}×</dd></div>}
                {job.confirmedAt && <div><dt className="inline text-muted-foreground">Auszeichnung bestätigt: </dt><dd className="inline">{formatDateTime(job.confirmedAt)} ({job.confirmedByName})</dd></div>}
              </dl>
              <JobActions jobId={job.id} status={job.status} printCount={job.printCount} />
            </CardContent>
          </Card>
          {previews.length > 0 && (
            <Card>
              <CardHeader><CardTitle>Vorschau</CardTitle><CardDescription>Entspricht dem PDF-Druck{job.items.length > previews.length ? ` (erste ${previews.length})` : ""}.</CardDescription></CardHeader>
              <CardContent className="grid gap-3">
                {previews.map((i) => <LabelPreview key={i.id} layout={job.layout} data={i.data} logoUrl={job.logoDataUrl} title={i.data.name} />)}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
