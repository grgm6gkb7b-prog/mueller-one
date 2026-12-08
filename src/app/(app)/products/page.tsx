import { Download, FilePlus2, Upload } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { ProductTable } from "@/components/products/product-table";
import { Button } from "@/components/ui/button";
import { Alert, PageHeader } from "@/components/ui/feedback";
import { NativeSelect } from "@/components/ui/input";
import { ASSORTMENT_LABELS, ASSORTMENT_TYPES, PRODUCT_STATUS, STATUS_LABELS } from "@/modules/products/schema";
import { listProducts, loadLookups } from "@/modules/products/service";
import { hasPermission } from "@/server/authz/guard";
import { AppError } from "@/server/errors";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Artikel" };

type SP = Record<string, string | undefined>;

export default async function ProductsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "product.read")) return <Forbidden />;
  const sp = await searchParams;
  const query = Object.fromEntries(Object.entries(sp).filter(([k, v]) => v && k !== "scan")) as Record<string, string>;

  let result: Awaited<ReturnType<typeof listProducts>> | null = null;
  let error: string | null = null;
  try {
    result = await listProducts(ctx, query);
  } catch (e) {
    error = e instanceof AppError ? e.message : "Die Artikelliste konnte nicht geladen werden.";
  }
  if (sp.scan === "1" && result?.exactMatchId) redirect(`/products/${result.exactMatchId}`);
  const lookups = await loadLookups(ctx.organizationId);
  const exportQuery = new URLSearchParams(query);
  exportQuery.delete("page");

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Product Intelligence"
        title="Artikel"
        description="Artikelstamm durchsuchen, filtern und pflegen. Die Suche findet Artikelnummer, Bezeichnung, Marke, Herstellerartikelnummer, Lieferantenartikelnummer und Barcodes."
        actions={
          <>
            {hasPermission(ctx, "product.export") && (
              <>
                <Button variant="outline" asChild>
                  <a href={`/api/v1/products/export?format=xlsx&${exportQuery}`}>
                    <Download /> Excel
                  </a>
                </Button>
                <Button variant="outline" asChild>
                  <a href={`/api/v1/products/export?format=csv&${exportQuery}`}>
                    <Download /> CSV
                  </a>
                </Button>
              </>
            )}
            {hasPermission(ctx, "product.import") && (
              <Button variant="outline" asChild>
                <Link href="/products/import">
                  <Upload /> Importieren
                </Link>
              </Button>
            )}
            {hasPermission(ctx, "product.create") && (
              <Button asChild>
                <Link href="/products/new">
                  <FilePlus2 /> Neuer Artikel
                </Link>
              </Button>
            )}
          </>
        }
      />

      <form method="get" className="grid gap-2 rounded-lg border bg-card p-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1.4fr_1fr_auto]" aria-label="Artikel filtern">
        <input
          name="q"
          type="search"
          defaultValue={sp.q ?? ""}
          placeholder="Suchbegriff oder Barcode"
          aria-label="Suchbegriff"
          className="h-9 rounded-md border border-input bg-card px-3 text-sm"
        />
        <NativeSelect name="status" defaultValue={sp.status ?? ""} aria-label="Status">
          <option value="">Alle Status</option>
          {PRODUCT_STATUS.map((s) => (
            <option key={s} value={s}>{STATUS_LABELS[s]}</option>
          ))}
        </NativeSelect>
        <NativeSelect name="assortmentType" defaultValue={sp.assortmentType ?? ""} aria-label="Sortimentsart">
          <option value="">Alle Sortimente</option>
          {ASSORTMENT_TYPES.map((s) => (
            <option key={s} value={s}>{ASSORTMENT_LABELS[s]}</option>
          ))}
        </NativeSelect>
        <NativeSelect name="categoryId" defaultValue={sp.categoryId ?? ""} aria-label="Warengruppe">
          <option value="">Alle Warengruppen</option>
          {lookups.categories.map((c) => (
            <option key={c.id} value={c.id}>{"  ".repeat(c.level)}{c.label}</option>
          ))}
        </NativeSelect>
        <NativeSelect name="maxQuality" defaultValue={sp.maxQuality ?? ""} aria-label="Datenqualität">
          <option value="">Jede Datenqualität</option>
          <option value="84">Verbesserungswürdig (&lt; 85)</option>
          <option value="59">Mangelhaft (&lt; 60)</option>
        </NativeSelect>
        <div className="flex gap-2">
          {sp.sort && <input type="hidden" name="sort" value={sp.sort} />}
          {sp.dir && <input type="hidden" name="dir" value={sp.dir} />}
          <Button type="submit">Filtern</Button>
          <Button variant="ghost" asChild>
            <Link href="/products">Zurücksetzen</Link>
          </Button>
        </div>
      </form>

      {sp.scan === "1" && result && !result.exactMatchId && (
        <Alert variant="info">Kein Artikel mit exakt dieser Nummer oder diesem Barcode – es werden ähnliche Treffer angezeigt.</Alert>
      )}
      {error && <Alert variant="danger" title="Fehler">{error}</Alert>}
      {result && <ProductTable result={result} query={query} canCreate={hasPermission(ctx, "product.create")} />}
    </div>
  );
}
