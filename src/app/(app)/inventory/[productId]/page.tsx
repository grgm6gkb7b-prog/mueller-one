import { ArrowLeftRight, Package } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { ReverseButton } from "@/components/inventory/actions";
import { Qty } from "@/components/inventory/nav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";
import { BUCKET_LABELS, BUCKETS, POSTING_TYPE_LABELS } from "@/modules/inventory/labels";
import { getProductStock } from "@/modules/inventory/service";
import { hasPermission } from "@/server/authz/guard";
import { NotFoundError } from "@/server/errors";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Artikelbestand" };

function sourceLink(sourceType: string, sourceId: string | null) {
  if (!sourceId) return null;
  if (sourceType === "GoodsReceipt") return `/goods-receipts/${sourceId}`;
  if (sourceType === "InventorySession") return `/stocktaking/${sourceId}`;
  if (sourceType === "PosReceipt") return `/pos/receipts/${sourceId}`;
  return null;
}

export default async function ProductStockPage({ params }: { params: Promise<{ productId: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "inventory.read")) return <Forbidden />;
  const { productId } = await params;
  const s = await getProductStock(ctx, productId).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const canReverse = hasPermission(ctx, "inventory.reverse");
  const canSeeOrders = hasPermission(ctx, "purchase.read");
  const u = s.product.unit;
  const tiles: [string, string][] = [["Buchbestand", s.totals.book], ...BUCKETS.map((b) => [BUCKET_LABELS[b], s.totals[b]] as [string, string])];

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<span className="font-mono">Artikel {s.product.articleNumber}</span>}
        title={s.product.name}
        description={`Basiseinheit: ${s.product.unitName}${s.product.defaultLocation ? ` · Standard-Lagerplatz: ${s.product.defaultLocation}` : ""}`}
        actions={
          <>
            {hasPermission(ctx, "product.read") && <Button variant="outline" asChild><Link href={`/products/${s.product.id}`}><Package /> Artikelstamm</Link></Button>}
            {hasPermission(ctx, "inventory.post") && <Button variant="accent" asChild><Link href={`/inventory/post?product=${s.product.id}`}><ArrowLeftRight /> Buchen</Link></Button>}
          </>
        }
      />
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {tiles.map(([label, v]) => (
          <div key={label} className="rounded-lg border bg-card p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-xl font-semibold"><Qty value={v} unit={u} /></dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Bestand je Lagerplatz</CardTitle></CardHeader>
          {s.locations.length === 0 ? (
            <EmptyState title="Kein Bestand" />
          ) : (
            <Table>
              <THead><tr><TH>Lagerplatz</TH><TH className="text-right">Buchbestand</TH>{BUCKETS.map((b) => <TH key={b} className="text-right">{BUCKET_LABELS[b]}</TH>)}</tr></THead>
              <TBody>
                {s.locations.map((l) => (
                  <TR key={l.locationId}>
                    <TD>{l.label}{!l.isActive && <Badge variant="outline" className="ml-1.5">deaktiviert</Badge>}</TD>
                    <TD className="text-right"><Qty value={l.book} /></TD>
                    {BUCKETS.map((b) => <TD key={b} className="text-right"><Qty value={l.buckets[b]} /></TD>)}
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
        <Card>
          <CardHeader><CardTitle>Planung</CardTitle><CardDescription>Werte aus dem Artikelstamm</CardDescription></CardHeader>
          <CardContent className="space-y-1.5 text-sm">
            <p className="flex justify-between"><span className="text-muted-foreground">Mindestbestand</span>{s.product.minStock ? <Qty value={s.product.minStock} unit={u} /> : "–"}</p>
            <p className="flex justify-between"><span className="text-muted-foreground">Sicherheitsbestand</span>{s.product.safetyStock ? <Qty value={s.product.safetyStock} unit={u} /> : "–"}</p>
            <p className="flex justify-between"><span className="text-muted-foreground">Zielbestand</span>{s.product.targetStock ? <Qty value={s.product.targetStock} unit={u} /> : "–"}</p>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Offene Bestellmenge / Zulauf</span>
              {s.incoming ? (
                <span className="text-right">
                  <Qty value={s.incoming.quantity} unit={u} />
                  {s.incoming.nextDate && <span className="block text-xs text-muted-foreground">nächste Lieferung {new Date(s.incoming.nextDate).toLocaleDateString("de-DE")}</span>}
                  {s.incoming.orders.map((o) => (
                    <span key={o.id} className="block text-xs">
                      {canSeeOrders ? <Link className="font-mono hover:underline" href={`/purchasing/${o.id}`}>{o.number}</Link> : <span className="font-mono">{o.number}</span>}: <Qty value={o.open} />
                    </span>
                  ))}
                </span>
              ) : "–"}
            </div>
            <p className="flex justify-between gap-2 border-t pt-2">
              <span className="text-muted-foreground">Zuletzt gezählt</span>
              {s.lastCount ? (
                <Link className="text-right hover:underline" href={`/stocktaking/${s.lastCount.sessionId}`}>
                  <Qty value={s.lastCount.countedQuantity} unit={u} /> an {s.lastCount.locationCode}<br />
                  <span className="text-xs text-muted-foreground">{s.lastCount.number}, {formatDateTime(s.lastCount.postedAt)}</span>
                </Link>
              ) : "–"}
            </p>
          </CardContent>
        </Card>
      </div>
      {s.reservations.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Aktive Reservierungen</CardTitle></CardHeader>
          <Table>
            <THead><tr><TH>Für</TH><TH>Lagerplatz</TH><TH className="text-right">Menge</TH><TH>Bis</TH><TH>Angelegt</TH></tr></THead>
            <TBody>
              {s.reservations.map((r) => (
                <TR key={r.id}><TD>{r.reference}</TD><TD>{r.locationLabel}</TD><TD className="text-right"><Qty value={r.quantity} unit={u} /></TD><TD>{r.expiresAt ? formatDateTime(r.expiresAt) : "–"}</TD><TD>{formatDateTime(r.createdAt)} · {r.createdByName}</TD></TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle>Warenbewegungen</CardTitle><CardDescription>Neueste zuerst (max. 200). Buchungen werden nie geändert; Korrekturen erscheinen als Storno.</CardDescription></CardHeader>
        {s.movements.length === 0 ? (
          <EmptyState title="Noch keine Bewegungen" />
        ) : (
          <Table>
            <THead><tr><TH>Zeitpunkt</TH><TH>Art</TH><TH>Lagerplatz</TH><TH>Bestandsart</TH><TH className="text-right">Menge</TH><TH>Grund / Beleg</TH><TH>Von</TH><TH /></tr></THead>
            <TBody>
              {s.movements.map((m) => {
                const link = sourceLink(m.sourceType, m.sourceId);
                return (
                  <TR key={`${m.postingId}-${m.lineNo}`}>
                    <TD className="whitespace-nowrap">{formatDateTime(m.postedAt)}</TD>
                    <TD>{POSTING_TYPE_LABELS[m.type]}{m.reversed && <Badge variant="outline" className="ml-1.5">storniert</Badge>}</TD>
                    <TD>{m.locationCode}</TD>
                    <TD className="text-muted-foreground">{BUCKET_LABELS[m.bucket]}</TD>
                    <TD className="text-right"><Qty value={m.quantity} signed /></TD>
                    <TD className="max-w-64 truncate">{link ? <Link className="hover:underline" href={link}>{m.reason ?? "Beleg"}</Link> : m.reason ?? "–"}</TD>
                    <TD className="whitespace-nowrap">{m.createdByName}</TD>
                    <TD>{canReverse && m.reversible && m.lineNo === 1 && <ReverseButton postingId={m.postingId} label={`${POSTING_TYPE_LABELS[m.type]} vom ${formatDateTime(m.postedAt)}`} />}</TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
