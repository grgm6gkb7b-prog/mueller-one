import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { DeleteFixtureButton, FixtureDialog, PlacementAddForm, PlacementEditor } from "@/components/space/forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, PageHeader } from "@/components/ui/feedback";
import { formatDateTime } from "@/lib/utils";
import { ADVICE_LABELS, FIXTURE_TYPE_LABELS, SPACE_ACTION_LABELS } from "@/modules/space/labels";
import { fixtureFormOptions, getFixture } from "@/modules/space/service";
import { hasPermission } from "@/server/authz/guard";
import { NotFoundError } from "@/server/errors";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Regal" };

const qty = (v: string | number) => Number(v).toLocaleString("de-DE", { maximumFractionDigits: 2 });

export default async function FixturePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "space.read")) return <Forbidden />;
  const { id } = await params;
  const f = await getFixture(ctx, id).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const canManage = hasPermission(ctx, "space.manage");
  const options = canManage ? await fixtureFormOptions(ctx, f.store.id) : null;
  const all = f.shelves.flatMap((s) => s.placements);
  const advice = all.filter((p) => p.advice && p.advice !== "NO_SALES");
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href={`/space?storeId=${f.store.id}`} className="hover:underline">← Flächen und Regale</Link>}
        title={`Regal ${f.code} · ${f.name}`}
        description={`${FIXTURE_TYPE_LABELS[f.type]} · ${qty(f.widthCm / 100)} m breit, ${f.depthCm} cm tief · ${f.shelfCount} Böden${f.categoryName ? ` · ${f.categoryName}` : ""}${f.locationCode ? ` · Lagerplatz ${f.locationCode}` : ""} · Markt ${f.store.code}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {!f.isActive && <Badge variant="outline">deaktiviert</Badge>}
            {canManage && options && (
              <FixtureDialog
                storeId={f.store.id}
                fixtureId={f.id}
                version={f.version}
                categories={options.categories}
                locations={options.locations}
                initial={{ code: f.code, name: f.name, type: f.type, categoryId: f.categoryId, locationId: f.locationId, x: f.x, y: f.y, widthCm: f.widthCm, depthCm: f.depthCm, rotation: f.rotation, shelfCount: f.shelfCount, note: f.note, isActive: f.isActive }}
              />
            )}
            {canManage && all.length === 0 && <DeleteFixtureButton fixtureId={f.id} />}
          </div>
        }
      />
      {f.note && <Alert variant="info" title="Notiz">{f.note}</Alert>}
      {advice.length > 0 && (
        <Alert variant="warning" title="Facing-Hinweise">
          <ul className="list-disc pl-5">
            {advice.map((p) => <li key={p.id}>{p.articleNumber} {p.name}: {ADVICE_LABELS[p.advice!]}{p.reachDays !== null ? ` (Reichweite ${qty(p.reachDays)} Tage)` : ""}{p.suggestedFacings ? `, Vorschlag ${p.suggestedFacings} Facings` : ""}</li>)}
          </ul>
        </Alert>
      )}
      <div className={canManage && f.isActive ? "grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]" : "space-y-5"}>
        <Card>
          <CardHeader>
            <CardTitle>Planogramm</CardTitle>
            <CardDescription>Ansicht von vorn, oberster Boden oben. Breite der Blöcke nach Facings × Breite je Facing (ohne Breite: nach Facings).</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {f.shelves.map((s) => (
              <section key={s.shelfNo} aria-label={`Boden ${s.shelfNo}`} className="rounded-md border">
                <div className="flex items-center justify-between border-b bg-muted/50 px-3 py-1 text-xs">
                  <span className="font-medium">Boden {s.shelfNo}</span>
                  <span className={s.usage.overfull ? "font-medium text-danger" : "text-muted-foreground"}>
                    {s.placements.length === 0 ? "leer" : s.usage.complete ? `${s.usage.usedCm} von ${f.widthCm} cm belegt (${s.usage.percent} %)${s.usage.overfull ? ", überbelegt" : ""}` : `${s.placements.reduce((n, p) => n + p.facings, 0)} Facings`}
                  </span>
                </div>
                {s.placements.length > 0 && (
                  <ul className="flex gap-1 p-2">
                    {s.placements.map((p) => (
                      <li key={p.id} style={{ flexGrow: p.facings * (p.facingWidthCm ?? 10), flexBasis: 0 }} className={`min-w-28 rounded border p-2 text-xs ${p.advice === "LOW" ? "border-warning bg-warning-soft" : p.advice === "NOT_SALEABLE" ? "border-danger bg-danger-soft" : p.advice === "HIGH" ? "border-muted-foreground bg-muted" : "bg-card"}`}>
                        <div className="flex items-start justify-between gap-1">
                          <Link href={`/products/${p.productId}`} className="hover:underline"><span className="font-mono">{p.articleNumber}</span><br />{p.name}</Link>
                          {canManage && <PlacementEditor fixtureId={f.id} shelfCount={f.shelfCount} placement={p} />}
                        </div>
                        <div className="mt-1 tabular-nums text-muted-foreground">
                          {p.facings} F. × {p.unitsPerFacing} = {p.capacity} {p.unit} · {qty(p.dailySales)}/Tag{p.reachDays !== null && ` · ${qty(p.reachDays)} T.`}
                        </div>
                        {p.advice && <Badge variant={p.advice === "LOW" ? "warning" : p.advice === "NOT_SALEABLE" ? "danger" : "neutral"}>{ADVICE_LABELS[p.advice]}{p.suggestedFacings ? ` → ${p.suggestedFacings} F.` : ""}</Badge>}
                        {p.otherFixtures.length > 0 && <div className="text-muted-foreground">auch auf {p.otherFixtures.join(", ")}</div>}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </CardContent>
        </Card>
        {canManage && f.isActive && (
          <Card className="h-fit">
            <CardHeader><CardTitle>Artikel platzieren</CardTitle></CardHeader>
            <CardContent><PlacementAddForm fixtureId={f.id} shelfCount={f.shelfCount} /></CardContent>
          </Card>
        )}
      </div>
      <Card>
        <CardHeader><CardTitle>Verlauf</CardTitle></CardHeader>
        <CardContent>
          <ul className="space-y-1 text-sm">
            {f.history.map((h) => (
              <li key={h.id}><span className="text-muted-foreground">{formatDateTime(h.createdAt)} · {h.userName}</span> · {SPACE_ACTION_LABELS[h.action] ?? h.action}{typeof h.changes.articleNumber === "string" && ` (${h.changes.articleNumber})`}</li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
