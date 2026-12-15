import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import * as React from "react";
import { Forbidden } from "@/components/forbidden";
import { CustomerEditDialog, type CustomerFormValues } from "@/components/sales/customer-forms";
import { SalesTabs } from "@/components/sales/nav";
import { SalesOrderCreateForm } from "@/components/sales/order-forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";
import { CUSTOMER_FIELD_LABELS, CUSTOMER_TYPE_LABELS, SALES_STATUS_LABELS, SALES_STATUS_VARIANT } from "@/modules/sales/labels";
import { getCustomer } from "@/modules/sales/customers";
import { hasPermission } from "@/server/authz/guard";
import { NotFoundError } from "@/server/errors";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Kunde" };

const show = (v: unknown) => (v === null || v === undefined || v === "" ? "–" : typeof v === "boolean" ? (v ? "Ja" : "Nein") : String(v));

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "customer.read")) return <Forbidden />;
  const { id } = await params;
  const c = await getCustomer(ctx, id).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const canManage = hasPermission(ctx, "customer.manage");
  const canOrders = hasPermission(ctx, "order.read");
  const canCreateOrder = hasPermission(ctx, "order.manage") && c.isActive;
  const fields = Object.fromEntries(Object.keys(CUSTOMER_FIELD_LABELS).map((k) => [k, c[k as keyof typeof c]])) as unknown as CustomerFormValues;
  const facts: [string, React.ReactNode][] = [
    ["Kundenart", CUSTOMER_TYPE_LABELS[c.type]],
    ["Ansprechpartner", c.contactPerson ?? "–"],
    ["Telefon", c.phone ?? "–"],
    ["E-Mail", c.email ? <a className="underline" href={`mailto:${c.email}`}>{c.email}</a> : "–"],
    ["Anschrift", [c.street, [c.postalCode, c.city].filter(Boolean).join(" "), c.country].filter(Boolean).join(", ") || "–"],
    ["USt-IdNr.", c.vatId ?? "–"],
    ["Angelegt", formatDateTime(c.createdAt)],
  ];
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href="/customers" className="hover:underline">Kunden</Link>}
        title={`${c.customerNumber} ${c.name}`}
        description={c.isActive ? undefined : "Dieser Kunde ist deaktiviert und kann für neue Aufträge nicht gewählt werden."}
        actions={canManage ? <CustomerEditDialog id={c.id} version={c.version} initial={fields} /> : undefined}
      />
      {canOrders && <SalesTabs current="/customers" />}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <Card>
          <CardHeader><CardTitle>Stammdaten</CardTitle></CardHeader>
          <CardContent className="space-y-1.5 text-sm">
            {facts.map(([k, v]) => <p key={k} className="flex justify-between gap-2"><span className="text-muted-foreground">{k}</span><span className="text-right">{v}</span></p>)}
            {c.note && <p className="border-t pt-2"><span className="text-muted-foreground">Notiz:</span> {c.note}</p>}
          </CardContent>
        </Card>
        {canCreateOrder && (
          <Card className="h-fit">
            <CardHeader><CardTitle>Neuer Beleg für diesen Kunden</CardTitle></CardHeader>
            <CardContent><SalesOrderCreateForm canCreateCustomer={false} initialCustomer={{ id: c.id, customerNumber: c.customerNumber, name: c.name, city: c.city }} /></CardContent>
          </Card>
        )}
      </div>
      {canOrders && (
        <Card>
          <CardHeader><CardTitle>Angebote und Aufträge</CardTitle></CardHeader>
          {c.orders.length === 0 ? (
            <EmptyState title="Noch keine Belege" />
          ) : (
            <Table>
              <THead><tr><TH>Nummer</TH><TH>Angelegt</TH><TH>Kundenzeichen</TH><TH>Status</TH></tr></THead>
              <TBody>
                {c.orders.map((o) => (
                  <TR key={o.id}>
                    <TD><Link className="font-mono text-xs hover:underline" href={`/orders/${o.id}`}>{o.number}</Link></TD>
                    <TD>{formatDateTime(o.createdAt)}</TD>
                    <TD>{o.customerReference ?? "–"}</TD>
                    <TD><Badge variant={SALES_STATUS_VARIANT[o.status]}>{SALES_STATUS_LABELS[o.status]}</Badge></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle>Änderungen</CardTitle><CardDescription>Jede Änderung am Kundenstamm wird protokolliert.</CardDescription></CardHeader>
        <Table>
          <THead><tr><TH>Zeitpunkt</TH><TH>Änderung</TH><TH>Person</TH></tr></THead>
          <TBody>
            {c.history.map((h) => (
              <TR key={h.id}>
                <TD className="whitespace-nowrap">{formatDateTime(h.createdAt)}</TD>
                <TD className="text-sm">
                  {h.action === "CREATE" ? "angelegt" : Object.entries(h.changes).map(([k, d]) => {
                    const x = d as { old?: unknown; new?: unknown };
                    return <div key={k}>{CUSTOMER_FIELD_LABELS[k] ?? k}: {show(x?.old)} → {show(x?.new)}</div>;
                  })}
                </TD>
                <TD>{h.userName ?? "–"}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Card>
    </div>
  );
}
