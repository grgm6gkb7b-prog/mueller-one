import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { SessionCreateForm } from "@/components/stocktaking/session-forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn, formatDateTime } from "@/lib/utils";
import { fmtEuro, SESSION_STATUS_LABELS, SESSION_STATUS_VARIANT } from "@/modules/inventory/labels";
import { loadLocationOptions } from "@/modules/inventory/settings";
import { listSessions } from "@/modules/stocktaking/service";
import { hasPermission } from "@/server/authz/guard";
import { db } from "@/server/db";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Inventur" };

const FILTERS = [
  { key: "COUNTING", label: "Laufend" },
  { key: "DONE", label: "Abgeschlossen" },
  { key: "ALL", label: "Alle" },
] as const;

export default async function StocktakingPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "stocktaking.count") && !hasPermission(ctx, "stocktaking.manage")) return <Forbidden />;
  const manager = hasPermission(ctx, "stocktaking.manage");
  const sp = await searchParams;
  const status = FILTERS.find((f) => f.key === sp.status)?.key ?? "COUNTING";
  const rows = await listSessions(ctx, { status });
  const [warehouses, locations, categories] = manager
    ? await Promise.all([
        db.warehouse.findMany({ where: { isActive: true, store: { organizationId: ctx.organizationId } }, include: { store: true }, orderBy: [{ store: { code: "asc" } }, { code: "asc" }] }),
        loadLocationOptions(ctx.organizationId),
        db.productCategory.findMany({ where: { organizationId: ctx.organizationId, isActive: true }, orderBy: { path: "asc" }, select: { id: true, code: true, name: true, level: true } }),
      ])
    : [[], [], []];
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Inventory Audit"
        title="Inventur"
        description="Zählen mit Scanner, auf Wunsch blind (ohne Anzeige des Buchbestands). Differenzen werden zum Stichtag berechnet und als Inventurbuchung ins Bestandsbuch geschrieben."
      />
      <div className={manager ? "grid gap-5 lg:grid-cols-[1fr_24rem]" : undefined}>
        <Card>
          <CardHeader className="flex-row flex-wrap items-center gap-3">
            <CardTitle>Inventuren</CardTitle>
            <nav className="ml-auto flex gap-1 text-sm" aria-label="Status">
              {FILTERS.map((f) => (
                <Link key={f.key} href={`/stocktaking?status=${f.key}`} aria-current={status === f.key ? "page" : undefined} className={cn("rounded-full border px-3 py-0.5", status === f.key ? "border-accent bg-accent-soft" : "hover:bg-muted")}>
                  {f.label}
                </Link>
              ))}
            </nav>
          </CardHeader>
          {rows.length === 0 ? (
            <EmptyState title="Keine Inventuren" description={manager ? "Lege rechts eine Inventur an." : "Sobald die Marktleitung eine Inventur startet, erscheint sie hier."} />
          ) : (
            <Table>
              <THead><tr><TH>Inventur</TH><TH>Bereich</TH><TH>Stichtag</TH><TH className="text-right">Gezählt</TH>{manager && <TH className="text-right">Differenzwert</TH>}<TH>Status</TH></tr></THead>
              <TBody>
                {rows.map((s) => (
                  <TR key={s.id}>
                    <TD><Link className="hover:underline" href={`/stocktaking/${s.id}`}><span className="font-mono text-xs">{s.number}</span> {s.title}</Link>{s.blind && <Badge variant="outline" className="ml-1.5">blind</Badge>}</TD>
                    <TD>{s.warehouseLabel}{s.categoryLabel && <div className="text-xs text-muted-foreground">{s.categoryLabel}</div>}</TD>
                    <TD>{formatDateTime(s.cutoffAt)}</TD>
                    <TD className="text-right tabular-nums">{s.countedCount} / {s.itemCount}</TD>
                    {manager && <TD className="text-right tabular-nums">{fmtEuro(s.differenceValue)}</TD>}
                    <TD><Badge variant={SESSION_STATUS_VARIANT[s.status]}>{SESSION_STATUS_LABELS[s.status]}</Badge></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
        {manager && (
          <Card className="h-fit">
            <CardHeader><CardTitle>Inventur starten</CardTitle></CardHeader>
            <CardContent>
              <SessionCreateForm
                warehouses={warehouses.map((w) => ({ id: w.id, label: `${w.store.code} · ${w.name}` }))}
                locations={locations.map((l) => ({ id: l.id, label: l.code, warehouseId: l.warehouseId }))}
                categories={categories.map((c) => ({ id: c.id, label: `${"  ".repeat(c.level)}${c.code} ${c.name}` }))}
              />
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
