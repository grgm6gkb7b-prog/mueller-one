import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import * as React from "react";
import { Forbidden } from "@/components/forbidden";
import { SupplierEditDialog, type SupplierFormValues } from "@/components/purchasing/supplier-forms";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";
import { fmtEuro } from "@/modules/inventory/labels";
import { STATUS_LABELS } from "@/modules/products/schema";
import { ORDER_STATUS_LABELS, ORDER_STATUS_VARIANT, SUPPLIER_FIELD_LABELS } from "@/modules/purchasing/labels";
import type { PurchaseOrderStatus } from "@/modules/purchasing/schema";
import { supplierRating } from "@/modules/purchasing/rating";
import { getConditions } from "@/modules/purchasing/conditions";
import { ConditionsCard } from "@/components/purchasing/conditions-card";
import { getSupplier } from "@/modules/purchasing/suppliers";
import { CriterionValue, fmtScore, GradeBadge } from "@/components/purchasing/rating-parts";
import { hasPermission } from "@/server/authz/guard";
import { NotFoundError } from "@/server/errors";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Lieferant" };

const show = (k: string, v: unknown) => {
  if (v === null || v === undefined || v === "") return "–";
  if (typeof v === "boolean") return v ? "Ja" : "Nein";
  if (k === "minOrderValue" || k === "freeFreightFrom") return fmtEuro(String(v));
  return String(v);
};

export default async function SupplierPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "supplier.read")) return <Forbidden />;
  const { id } = await params;
  const s = await getSupplier(ctx, id).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const canManage = hasPermission(ctx, "supplier.manage");
  const canOrders = hasPermission(ctx, "purchase.read");
  const [rating, conditions] = await Promise.all([canOrders ? supplierRating(ctx, id) : Promise.resolve(null), getConditions(ctx, id)]);
  const { version, articles, orders, history } = s;
  const fields = Object.fromEntries(Object.keys(SUPPLIER_FIELD_LABELS).map((k) => [k, s[k as keyof typeof s]])) as unknown as SupplierFormValues;
  const facts: [string, React.ReactNode][] = [
    ["Ansprechpartner", s.contactPerson ?? "–"],
    ["Telefon", s.phone ?? "–"],
    ["E-Mail", s.email ? <a className="underline" href={`mailto:${s.email}`}>{s.email}</a> : "–"],
    ["Bestellungen an", s.orderEmail ?? s.email ?? "–"],
    ["Anschrift", [s.street, [s.postalCode, s.city].filter(Boolean).join(" "), s.country].filter(Boolean).join(", ") || "–"],
    ["GLN", s.gln ?? "–"],
    ["Unsere Kundennummer", s.customerNumber ?? "–"],
    ["Zahlungsbedingungen", s.paymentTerms ?? "–"],
    ["Mindestbestellwert", s.minOrderValue ? fmtEuro(s.minOrderValue) : "–"],
    ["Frachtfrei ab", s.freeFreightFrom ? fmtEuro(s.freeFreightFrom) : "–"],
    ["Lieferzeit", s.leadTimeDays !== null ? `${s.leadTimeDays} Tage` : "–"],
  ];
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href="/suppliers" className="hover:underline">Lieferanten</Link>}
        title={`${s.supplierNumber} ${s.name}`}
        description={s.isActive ? undefined : "Dieser Lieferant ist deaktiviert und kann nicht mehr bestellt werden."}
        actions={
          <div className="flex gap-2">
            {canOrders && s.isActive && <Link className="inline-flex h-9 items-center rounded-md border px-3 text-sm hover:bg-muted" href={`/purchasing/suggestions`}>Bestellvorschlag</Link>}
            {canManage && <SupplierEditDialog id={s.id} version={version} initial={fields} />}
          </div>
        }
      />
      <div className="grid gap-5 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <Card className="h-fit">
          <CardHeader><CardTitle>Stammdaten und Konditionen</CardTitle>{!s.isActive && <Badge>deaktiviert</Badge>}</CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-1.5 text-sm">
              {facts.map(([k, v]) => (<React.Fragment key={k}><dt className="text-muted-foreground">{k}</dt><dd>{v}</dd></React.Fragment>))}
            </dl>
            {s.note && <p className="mt-3 whitespace-pre-line text-sm">{s.note}</p>}
          </CardContent>
        </Card>
        <div className="space-y-5">
          {rating && (
            <Card>
              <CardHeader className="flex-row flex-wrap items-center gap-3">
                <div>
                  <CardTitle>Bewertung</CardTitle>
                  <CardDescription>Letzte zwölf Monate aus {rating.rating.documents} {rating.rating.documents === 1 ? "Beleg" : "Belegen"}</CardDescription>
                </div>
                <Link className="ml-auto text-sm underline" href={`/purchasing/ratings/${s.id}`}>Details und Verlauf</Link>
              </CardHeader>
              <CardContent>
                {rating.rating.score === null ? (
                  <p className="text-sm text-muted-foreground">Noch keine Lieferungen oder Rechnungen im Zeitraum.</p>
                ) : (
                  <div className="flex flex-wrap items-start gap-x-8 gap-y-3 text-sm">
                    <div><p className="text-2xl font-semibold tabular-nums">{fmtScore(rating.rating.score)} <span className="text-sm font-normal text-muted-foreground">von 100</span></p><GradeBadge grade={rating.rating.grade} provisional={rating.rating.provisional} /></div>
                    <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1">
                      {rating.rating.criteria.map((c) => (<React.Fragment key={c.key}><dt className="text-muted-foreground">{c.label}</dt><dd><CriterionValue c={c} /></dd></React.Fragment>))}
                    </dl>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
      <SectionTabs
        sections={[
          { id: "artikel", label: "Artikel", count: articles.length, content: (
          <Card>
            <CardHeader>
              <CardTitle>Artikel</CardTitle>
              <CardDescription>Zuordnung, Einkaufspreise und Mindestmengen werden im Artikelstamm gepflegt.</CardDescription>
            </CardHeader>
            {articles.length === 0 ? (
              <EmptyState title="Keine Artikel zugeordnet" />
            ) : (
              <Table>
                <THead><tr><TH>Artikel</TH><TH>Lief.-Art.-Nr.</TH><TH className="text-right">EK netto</TH><TH className="text-right">Mindestmenge</TH><TH className="text-right">Lieferzeit</TH></tr></THead>
                <TBody>
                  {articles.map((a) => (
                    <TR key={a.productId}>
                      <TD>
                        <Link className="hover:underline" href={`/products/${a.productId}`}><span className="font-mono text-xs">{a.articleNumber}</span> {a.name}</Link>
                        {a.isPreferred && <Badge variant="accent" className="ml-1.5">Hauptlieferant</Badge>}
                        {!a.isActive && <Badge className="ml-1.5">inaktiv</Badge>}
                        {a.status !== "ACTIVE" && <Badge variant="warning" className="ml-1.5">{STATUS_LABELS[a.status as keyof typeof STATUS_LABELS] ?? a.status}</Badge>}
                      </TD>
                      <TD className="font-mono text-xs">{a.supplierArticleNumber ?? "–"}</TD>
                      <TD className="text-right tabular-nums">{a.netPrice ? `${fmtEuro(a.netPrice)} / ${a.unit}` : "–"}</TD>
                      <TD className="text-right tabular-nums">{a.minOrderQuantity ? `${Number(a.minOrderQuantity).toLocaleString("de-DE")} ${a.unit}` : "–"}</TD>
                      <TD className="text-right tabular-nums">{a.leadTimeDays !== null ? `${a.leadTimeDays} Tg.` : "–"}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Card>
          ) },
          { id: "bestellungen", label: "Letzte Bestellungen", count: orders.length, content: canOrders ? (
            <Card>
              <CardHeader><CardTitle>Letzte Bestellungen</CardTitle></CardHeader>
              {orders.length === 0 ? (
                <EmptyState title="Noch keine Bestellungen" />
              ) : (
                <Table>
                  <THead><tr><TH>Nummer</TH><TH>Angelegt</TH><TH>Liefertermin</TH><TH>Status</TH></tr></THead>
                  <TBody>
                    {orders.map((o) => (
                      <TR key={o.id}>
                        <TD><Link className="font-mono text-xs hover:underline" href={`/purchasing/${o.id}`}>{o.number}</Link></TD>
                        <TD>{formatDateTime(o.createdAt)}</TD>
                        <TD>{o.expectedDeliveryDate ? new Date(`${o.expectedDeliveryDate}T12:00:00Z`).toLocaleDateString("de-DE") : "–"}</TD>
                        <TD><Badge variant={ORDER_STATUS_VARIANT[o.status as PurchaseOrderStatus]}>{ORDER_STATUS_LABELS[o.status as PurchaseOrderStatus]}</Badge></TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              )}
            </Card>
          ) : null },
          { id: "konditionen", label: "Konditionen", content: (
          <ConditionsCard c={conditions} canManage={canManage} />
          ) },
          { id: "historie", label: "Änderungshistorie", count: history.length, content: (
          <Card>
            <CardHeader><CardTitle>Änderungshistorie</CardTitle></CardHeader>
            {history.length === 0 ? (
              <EmptyState title="Keine Änderungen protokolliert" />
            ) : (
              <CardContent>
                <ol className="space-y-3 text-sm">
                  {history.map((h) => (
                    <li key={h.id}>
                      <p className="font-medium">{h.action === "CREATE" ? "Angelegt" : "Geändert"} <span className="font-normal text-muted-foreground">· {formatDateTime(h.createdAt)} · {h.userName ?? "System"}</span></p>
                      {h.action === "UPDATE" && (
                        <ul className="mt-1 space-y-0.5">
                          {Object.entries(h.changes as Record<string, { old: unknown; new: unknown }>).map(([k, c]) => (
                            <li key={k}><span className="text-muted-foreground">{SUPPLIER_FIELD_LABELS[k] ?? k}:</span> <span className="line-through decoration-danger/40">{show(k, c.old)}</span> → {show(k, c.new)}</li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                </ol>
              </CardContent>
            )}
          </Card>
          ) },
        ]}
      />
        </div>
      </div>
    </div>
  );
}
