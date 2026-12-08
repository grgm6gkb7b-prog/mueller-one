import type { Metadata } from "next";
import Link from "next/link";
import { QualityChart } from "@/components/dashboard/quality-chart";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { AUDIT_ACTION_LABELS } from "@/modules/products/labels";
import { hasPermission } from "@/server/authz/guard";
import { db } from "@/server/db";
import { pageContext } from "@/server/page-context";
import { formatDateTime } from "@/lib/utils";

export const metadata: Metadata = { title: "Control Center" };

function Kpi({ label, value, hint, href }: { label: string; value: string; hint: string; href?: string }) {
  const body = (
    <Card className="h-full transition-colors hover:border-accent/50">
      <CardContent className="space-y-1">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
        <p className="text-3xl font-semibold tabular-nums">{value}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </CardContent>
    </Card>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

export default async function ControlCenterPage() {
  const ctx = await pageContext();
  const canRead = hasPermission(ctx, "product.read");
  const orgId = ctx.organizationId;

  if (!canRead) {
    return (
      <div className="space-y-5">
        <PageHeader title={`Guten Tag, ${ctx.userName}`} description="Für Ihre Rolle sind noch keine Kennzahlen verfügbar." />
      </div>
    );
  }

  const [total, active, draft, avg, poor, buckets, recent] = await Promise.all([
    db.product.count({ where: { organizationId: orgId } }),
    db.product.count({ where: { organizationId: orgId, status: "ACTIVE" } }),
    db.product.count({ where: { organizationId: orgId, status: "DRAFT" } }),
    db.product.aggregate({ where: { organizationId: orgId, status: { not: "DELISTED" } }, _avg: { qualityScore: true } }),
    db.product.count({ where: { organizationId: orgId, qualityScore: { lt: 60 }, status: { not: "DELISTED" } } }),
    db.$queryRaw<{ bucket: number; count: bigint }[]>`
      SELECT LEAST(width_bucket(quality_score, 0, 100, 5), 5) AS bucket, count(*) AS count
      FROM products WHERE organization_id = ${orgId}::uuid AND status <> 'DELISTED'
      GROUP BY 1 ORDER BY 1`,
    hasPermission(ctx, "product.history")
      ? db.auditLog.findMany({ where: { organizationId: orgId, entityType: "Product" }, orderBy: { createdAt: "desc" }, take: 8 })
      : Promise.resolve([]),
  ]);

  const labels = ["0–19", "20–39", "40–59", "60–79", "80–100"];
  const chart = labels.map((label, i) => ({ label, count: Number(buckets.find((b) => Number(b.bucket) === i + 1)?.count ?? 0) }));
  const productNames = recent.length
    ? new Map((await db.product.findMany({ where: { id: { in: recent.map((r) => r.entityId) } }, select: { id: true, name: true, articleNumber: true } })).map((p) => [p.id, p]))
    : new Map();

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Control Center"
        title={`Guten Tag, ${ctx.userName}`}
        description="Alle Kennzahlen werden live aus dem Artikelstamm berechnet. Umsatz-, Bestands- und Einkaufskennzahlen erscheinen, sobald die entsprechenden Module Daten liefern."
      />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Artikel gesamt" value={total.toLocaleString("de-DE")} hint={`${active.toLocaleString("de-DE")} aktiv`} href="/products" />
        <Kpi label="In Anlage" value={draft.toLocaleString("de-DE")} hint="Status „In Anlage“" href="/products?status=DRAFT" />
        <Kpi label="Ø Datenqualität" value={avg._avg.qualityScore !== null ? Math.round(avg._avg.qualityScore).toString() : "–"} hint="Score 0–100, ohne ausgelistete Artikel" />
        <Kpi label="Mangelhafte Stammdaten" value={poor.toLocaleString("de-DE")} hint="Score unter 60 – zur Bearbeitung" href="/products?maxQuality=59&sort=qualityScore" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Verteilung der Datenqualität</CardTitle>
            <CardDescription>Anzahl Artikel je Score-Bereich</CardDescription>
          </CardHeader>
          <CardContent>{total === 0 ? <EmptyState title="Noch keine Artikel" /> : <QualityChart data={chart} />}</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Letzte Stammdatenänderungen</CardTitle>
            <CardDescription>Aus dem unveränderlichen Änderungsprotokoll</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {recent.length === 0 ? (
              <EmptyState title="Keine Änderungen" />
            ) : (
              <ul className="divide-y">
                {recent.map((r) => {
                  const p = productNames.get(r.entityId);
                  return (
                    <li key={r.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                      <div className="min-w-0">
                        <Link href={`/products/${r.entityId}`} className="block truncate font-medium hover:text-accent">
                          {p ? `${p.articleNumber} · ${p.name}` : r.entityId}
                        </Link>
                        <span className="text-xs text-muted-foreground">{AUDIT_ACTION_LABELS[r.action] ?? r.action} · {r.userName ?? "System"}</span>
                      </div>
                      <span className="shrink-0 text-xs text-muted-foreground">{formatDateTime(r.createdAt)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
      <p className="text-xs text-muted-foreground">Individuell konfigurierbare Dashboards sind geplant (siehe Roadmap).</p>
    </div>
  );
}
