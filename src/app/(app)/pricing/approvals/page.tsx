import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { ApprovalActions } from "@/components/pricing/approval-actions";
import { MarginValue } from "@/components/pricing/price-badges";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { formatDateTime } from "@/lib/utils";
import { fmtMoney } from "@/modules/pricing/evaluate";
import { listApprovals } from "@/modules/pricing/service";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Preisfreigaben" };

const TABS = [
  { key: "PENDING", label: "Offen" },
  { key: "APPROVED", label: "Freigegeben" },
  { key: "REJECTED", label: "Abgelehnt" },
  { key: "ALL", label: "Alle" },
];
const STATUS_TEXT: Record<string, { text: string; variant: "warning" | "success" | "danger" | "outline" }> = {
  PENDING: { text: "Offen", variant: "warning" },
  APPROVED: { text: "Freigegeben", variant: "success" },
  REJECTED: { text: "Abgelehnt", variant: "danger" },
  CANCELLED: { text: "Zurückgezogen", variant: "outline" },
};

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "price.read")) return <Forbidden />;
  const { status = "PENDING" } = await searchParams;
  const items = await listApprovals(ctx, { status });
  const canApprove = hasPermission(ctx, "price.approve");

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href="/pricing" className="hover:underline">Preise</Link>}
        title="Preisfreigaben"
        description="Kritische Preisänderungen (negative Marge, fehlender Einkaufspreis, Unterschreiten der Preisuntergrenze, große Änderungen) werden erst nach Freigabe durch eine zweite Person gültig. Eigene Anträge können nicht selbst freigegeben werden."
      />
      <nav className="flex flex-wrap gap-2" aria-label="Status">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={t.key === "PENDING" ? "/pricing/approvals" : `/pricing/approvals?status=${t.key}`}
            aria-current={status === t.key ? "page" : undefined}
            className={cn("rounded-full border px-3 py-1 text-sm", status === t.key ? "border-accent bg-accent-soft font-medium text-foreground" : "bg-card hover:bg-muted")}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {!canApprove && status === "PENDING" && items.length > 0 && (
        <p className="text-sm text-muted-foreground">Sie können Anträge einsehen; freigeben dürfen Personen mit dem Recht „Preisänderungen freigeben“.</p>
      )}
      {items.length === 0 ? (
        <Card><EmptyState title={status === "PENDING" ? "Keine offenen Freigaben" : "Keine Einträge"} description={status === "PENDING" ? "Alle Preisänderungen sind entschieden." : undefined} /></Card>
      ) : (
        <div className="space-y-3">
          {items.map((a) => (
            <Card key={a.id}>
              <CardContent className="grid gap-4 md:grid-cols-[minmax(0,1fr)_320px]">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={STATUS_TEXT[a.status].variant}>{STATUS_TEXT[a.status].text}</Badge>
                    {a.product && (
                      <Link className="font-medium hover:underline" href={`/pricing/${a.product.id}`}>
                        <span className="font-mono text-xs">{a.product.articleNumber}</span> {a.product.name}
                      </Link>
                    )}
                  </div>
                  <p className="text-sm">{a.summary}</p>
                  {a.price && (
                    <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
                      <div><dt className="inline text-muted-foreground">Neuer Preis: </dt><dd className="inline font-semibold tabular-nums">{fmtMoney(a.price.grossPrice)}</dd></div>
                      <div><dt className="inline text-muted-foreground">Einstand: </dt><dd className="inline tabular-nums">{fmtMoney(a.price.landedCost)}</dd></div>
                      <div><dt className="inline text-muted-foreground">Spanne: </dt><dd className="inline"><MarginValue value={a.price.marginPercent} /></dd></div>
                      <div><dt className="inline text-muted-foreground">Gültig ab: </dt><dd className="inline">{formatDateTime(a.price.effectiveFrom ?? a.price.validFrom)}{a.price.validTo ? ` bis ${formatDateTime(a.price.validTo)}` : ""}</dd></div>
                    </dl>
                  )}
                  <ul className="space-y-0.5 text-sm text-warning">
                    {a.reasons.map((r) => (
                      <li key={r.code}>{r.message}</li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground">
                    Beantragt von {a.requestedByName} am {formatDateTime(a.requestedAt)}
                    {a.price?.reason ? ` · Begründung: „${a.price.reason}“` : ""}
                    {a.decidedByName ? ` · Entschieden von ${a.decidedByName} am ${formatDateTime(a.decidedAt)}${a.comment ? `: „${a.comment}“` : ""}` : ""}
                  </p>
                </div>
                <div>
                  {a.canDecide ? (
                    <ApprovalActions approvalId={a.id} />
                  ) : a.status === "PENDING" && a.requestedById === ctx.userId ? (
                    <p className="text-sm text-muted-foreground">Ihr eigener Antrag – die Freigabe erfolgt durch eine zweite Person.</p>
                  ) : null}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
