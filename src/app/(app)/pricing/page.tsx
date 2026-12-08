import { ClipboardCheck, Settings2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { FLAG_TEXT, MarginValue } from "@/components/pricing/price-badges";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, EmptyState, PageHeader } from "@/components/ui/feedback";
import { NativeSelect } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { fmtMoney } from "@/modules/pricing/evaluate";
import { listPricing } from "@/modules/pricing/list";
import { PRICING_FILTER_LABELS, PRICING_FILTERS } from "@/modules/pricing/schema";
import { loadLookups } from "@/modules/products/service";
import { hasPermission } from "@/server/authz/guard";
import { AppError } from "@/server/errors";
import { pageContext } from "@/server/page-context";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Preise" };

type SP = Record<string, string | undefined>;

export default async function PricingPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "price.read")) return <Forbidden />;
  const sp = await searchParams;
  const query = Object.fromEntries(Object.entries(sp).filter(([, v]) => v)) as Record<string, string>;
  let result: Awaited<ReturnType<typeof listPricing>> | null = null;
  let error: string | null = null;
  try {
    result = await listPricing(ctx, query);
  } catch (e) {
    error = e instanceof AppError ? e.message : "Die Preisübersicht konnte nicht geladen werden.";
  }
  const lookups = await loadLookups(ctx.organizationId);
  const href = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams(query);
    for (const [k, v] of Object.entries(patch)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    const s = p.toString();
    return s ? `/pricing?${s}` : "/pricing";
  };
  const filter = sp.filter ?? "ALL";
  const totalPages = result ? Math.max(1, Math.ceil(result.total / result.pageSize)) : 1;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Pricing"
        title="Preise und Kalkulation"
        description="Gültige Verkaufspreise, Einstandspreise und Handelsspannen. Die Prüfliste zeigt Artikel ohne Preis, ohne Einkaufspreis und mit negativer Marge."
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href="/pricing/approvals">
                <ClipboardCheck /> Freigaben{result && result.counts.PENDING > 0 ? ` (${result.counts.PENDING})` : ""}
              </Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href="/pricing/settings">
                <Settings2 /> Regeln und Kasse
              </Link>
            </Button>
          </>
        }
      />

      {result && (
        <nav aria-label="Prüffilter" className="flex flex-wrap gap-2">
          {PRICING_FILTERS.map((f) => (
            <Link
              key={f}
              href={href({ filter: f === "ALL" ? undefined : f, page: undefined })}
              aria-current={filter === f ? "page" : undefined}
              className={cn(
                "inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm transition-colors",
                filter === f ? "border-accent bg-accent-soft font-medium text-foreground" : "bg-card hover:bg-muted",
              )}
            >
              {PRICING_FILTER_LABELS[f]}
              <span className={cn("tabular-nums text-xs", f === "NEGATIVE_MARGIN" && result.counts[f] > 0 ? "font-semibold text-danger" : "text-muted-foreground")}>{result.counts[f]}</span>
            </Link>
          ))}
        </nav>
      )}

      <form method="get" className="grid gap-2 rounded-lg border bg-card p-3 sm:grid-cols-[2fr_1.4fr_auto]" aria-label="Preise filtern">
        {sp.filter && <input type="hidden" name="filter" value={sp.filter} />}
        <input name="q" type="search" defaultValue={sp.q ?? ""} placeholder="Artikelnummer, Bezeichnung oder Barcode" aria-label="Suchbegriff" className="h-9 rounded-md border border-input bg-card px-3 text-sm" />
        <NativeSelect name="categoryId" defaultValue={sp.categoryId ?? ""} aria-label="Warengruppe">
          <option value="">Alle Warengruppen</option>
          {lookups.categories.map((c) => (
            <option key={c.id} value={c.id}>{"  ".repeat(c.level)}{c.label}</option>
          ))}
        </NativeSelect>
        <div className="flex gap-2">
          <Button type="submit">Filtern</Button>
          <Button variant="ghost" asChild>
            <Link href="/pricing">Zurücksetzen</Link>
          </Button>
        </div>
      </form>

      {error && <Alert variant="danger" title="Fehler">{error}</Alert>}
      {result && (
        <div className="rounded-lg border bg-card">
          {result.items.length === 0 ? (
            <EmptyState title="Keine Artikel gefunden" description="Für diese Auswahl gibt es keine Treffer." />
          ) : (
            <Table>
              <THead>
                <tr>
                  <TH>Artikelnr.</TH>
                  <TH>Bezeichnung</TH>
                  <TH className="text-right">VK brutto</TH>
                  <TH className="text-right">Einstand</TH>
                  <TH className="text-right">Spanne</TH>
                  <TH className="text-right">Ziel</TH>
                  <TH>Hinweise</TH>
                </tr>
              </THead>
              <TBody>
                {result.items.map((i) => (
                  <TR key={i.id}>
                    <TD className="font-mono text-xs">
                      <Link className="hover:underline" href={`/pricing/${i.id}`}>{i.articleNumber}</Link>
                    </TD>
                    <TD>
                      <Link className="font-medium hover:underline" href={`/pricing/${i.id}`}>{i.name}</Link>
                      {i.category && <div className="text-xs text-muted-foreground">{i.category}</div>}
                    </TD>
                    <TD className="text-right tabular-nums whitespace-nowrap">
                      {i.grossPrice ? (
                        <>
                          {i.isPromotion && <Badge variant="accent" className="mr-1.5">Aktion</Badge>}
                          {fmtMoney(i.grossPrice)}
                          {i.isPromotion && i.regularGrossPrice && <div className="text-xs text-muted-foreground">regulär {fmtMoney(i.regularGrossPrice)}</div>}
                        </>
                      ) : (
                        <span className="text-muted-foreground">–</span>
                      )}
                    </TD>
                    <TD className="text-right tabular-nums">{i.landedCost ? fmtMoney(i.landedCost) : <span className="text-muted-foreground">–</span>}</TD>
                    <TD className="text-right"><MarginValue value={i.marginPercent} target={i.targetMarginPercent} /></TD>
                    <TD className="text-right tabular-nums text-muted-foreground">{i.targetMarginPercent.replace(".", ",")} %</TD>
                    <TD>
                      <div className="flex flex-wrap gap-1">
                        {i.flags.map((f) => (
                          <Badge key={f} variant={FLAG_TEXT[f].variant}>{FLAG_TEXT[f].text}</Badge>
                        ))}
                        {i.pendingCount > 0 && <Badge variant="warning">Freigabe offen</Badge>}
                        {i.scheduledCount > 0 && <Badge variant="accent">Preiswechsel geplant</Badge>}
                      </div>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
          <nav className="flex items-center justify-between gap-2 border-t px-3 py-2 text-sm" aria-label="Seitennavigation">
            <span className="text-muted-foreground">
              {result.total.toLocaleString("de-DE")} Artikel · Seite {result.page} von {totalPages}
            </span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" asChild>
                {result.page > 1 ? <Link href={href({ page: String(result.page - 1) })}>Zurück</Link> : <span aria-disabled className="opacity-50">Zurück</span>}
              </Button>
              <Button variant="outline" size="sm" asChild>
                {result.page < totalPages ? <Link href={href({ page: String(result.page + 1) })}>Weiter</Link> : <span aria-disabled className="opacity-50">Weiter</span>}
              </Button>
            </div>
          </nav>
        </div>
      )}
    </div>
  );
}
