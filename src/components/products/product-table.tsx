"use client";
import { ArrowDown, ArrowUp, ArrowUpDown, Bookmark, Columns3, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/feedback";
import { Checkbox } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { ASSORTMENT_LABELS } from "@/modules/products/schema";
import type { ProductListResult } from "@/modules/products/service";
import { formatDateTime } from "@/lib/utils";
import { QualityBadge, StatusBadge } from "./badges";

type Column = { key: string; label: string; sortKey?: string; defaultVisible: boolean };

const COLUMNS: Column[] = [
  { key: "articleNumber", label: "Artikelnr.", sortKey: "articleNumber", defaultVisible: true },
  { key: "name", label: "Bezeichnung", sortKey: "name", defaultVisible: true },
  { key: "brand", label: "Marke", sortKey: "brand", defaultVisible: true },
  { key: "gtin", label: "GTIN/EAN", defaultVisible: true },
  { key: "category", label: "Warengruppe", defaultVisible: true },
  { key: "assortmentType", label: "Sortiment", defaultVisible: false },
  { key: "baseUnit", label: "Einheit", defaultVisible: false },
  { key: "salesPrice", label: "VK brutto", defaultVisible: true },
  { key: "status", label: "Status", sortKey: "status", defaultVisible: true },
  { key: "qualityScore", label: "Qualität", sortKey: "qualityScore", defaultVisible: true },
  { key: "updatedAt", label: "Geändert", sortKey: "updatedAt", defaultVisible: false },
];

const COLS_KEY = "m1.products.columns";
const VIEWS_KEY = "m1.products.views";

type SavedView = { name: string; query: string };

function useLocalState<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = React.useState<T>(initial);
  React.useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- gespeicherte Einstellung nach der Hydration übernehmen
      if (raw) setValue(JSON.parse(raw));
    } catch {
      /* ungültiger Eintrag wird ignoriert */
    }
  }, [key]);
  const set = (v: T) => {
    setValue(v);
    localStorage.setItem(key, JSON.stringify(v));
  };
  return [value, set];
}

export function ProductTable({ result, query, canCreate }: { result: ProductListResult; query: Record<string, string>; canCreate: boolean }) {
  const router = useRouter();
  const [visible, setVisible] = useLocalState<string[]>(COLS_KEY, COLUMNS.filter((c) => c.defaultVisible).map((c) => c.key));
  const [views, setViews] = useLocalState<SavedView[]>(VIEWS_KEY, []);
  const [showColumns, setShowColumns] = React.useState(false);

  const href = (patch: Record<string, string | undefined>) => {
    const params = new URLSearchParams(query);
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) params.delete(k);
      else params.set(k, v);
    }
    return `/products?${params}`;
  };

  const currentSort = query.sort ?? "articleNumber";
  const currentDir = query.dir ?? "asc";
  const totalPages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const cols = COLUMNS.filter((c) => visible.includes(c.key));

  const [naming, setNaming] = React.useState(false);
  const saveView = (name: string) => {
    setNaming(false);
    if (!name.trim()) return;
    const params = new URLSearchParams(query);
    params.delete("page");
    setViews([...views.filter((v) => v.name !== name.trim()), { name: name.trim(), query: params.toString() }]);
  };

  const cell = (key: string, p: ProductListResult["items"][number]) => {
    switch (key) {
      case "articleNumber":
        return <span className="font-mono text-xs">{p.articleNumber}</span>;
      case "name":
        return (
          <Link href={`/products/${p.id}`} className="font-medium hover:text-accent hover:underline">
            {p.name}
          </Link>
        );
      case "gtin":
        return <span className="font-mono text-xs">{p.gtin ?? <span className="text-muted-foreground">–</span>}</span>;
      case "salesPrice":
        return p.salesPrice ? (
          <span className="whitespace-nowrap tabular-nums">
            {Number(p.salesPrice).toLocaleString("de-DE", { style: "currency", currency: "EUR" })}{p.isPromotion && <span className="ml-1 text-xs font-medium text-accent">Aktion</span>}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">kein Preis</span>
        );
      case "status":
        return <StatusBadge status={p.status} />;
      case "qualityScore":
        return <QualityBadge score={p.qualityScore} />;
      case "assortmentType":
        return ASSORTMENT_LABELS[p.assortmentType as keyof typeof ASSORTMENT_LABELS];
      case "updatedAt":
        return <span className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(p.updatedAt)}</span>;
      default: {
        const v = p[key as keyof typeof p];
        return v ?? <span className="text-muted-foreground">–</span>;
      }
    }
  };

  return (
    <div className="rounded-lg border bg-card">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-sm">
        <span className="text-muted-foreground" aria-live="polite">
          {result.total.toLocaleString("de-DE")} {result.total === 1 ? "Artikel" : "Artikel"}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {views.length > 0 && (
            <select
              aria-label="Gespeicherte Filteransicht öffnen"
              className="h-8 rounded-md border border-input bg-card px-2 text-xs"
              value=""
              onChange={(e) => e.target.value && router.push(`/products?${e.target.value}`)}
            >
              <option value="">Gespeicherte Ansichten …</option>
              {views.map((v) => (
                <option key={v.name} value={v.query}>{v.name}</option>
              ))}
            </select>
          )}
          {naming ? (
            <form
              className="flex items-center gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                saveView(String(new FormData(e.currentTarget).get("viewName") ?? ""));
              }}
            >
              <input name="viewName" autoFocus aria-label="Name der Filteransicht" placeholder="Name der Ansicht" className="h-8 w-40 rounded-md border border-input bg-card px-2 text-xs" />
              <Button size="sm" type="submit">Speichern</Button>
              <Button size="sm" variant="ghost" type="button" onClick={() => setNaming(false)}>Abbrechen</Button>
            </form>
          ) : (
            <Button variant="outline" size="sm" onClick={() => setNaming(true)}>
              <Bookmark /> Ansicht speichern
            </Button>
          )}
          {views.length > 0 && (
            <Button variant="ghost" size="sm" onClick={() => setViews([])} title="Alle gespeicherten Ansichten löschen">
              <Trash2 /> <span className="sr-only">Gespeicherte Ansichten löschen</span>
            </Button>
          )}
          <div className="relative">
            <Button variant="outline" size="sm" aria-expanded={showColumns} onClick={() => setShowColumns((s) => !s)}>
              <Columns3 /> Spalten
            </Button>
            {showColumns && (
              <fieldset className="absolute right-0 z-20 mt-1 w-52 space-y-1 rounded-md border bg-card p-2 shadow-lg">
                <legend className="sr-only">Sichtbare Spalten</legend>
                {COLUMNS.map((c) => (
                  <label key={c.key} className="flex items-center gap-2 rounded px-1 py-1 text-sm hover:bg-muted">
                    <Checkbox
                      checked={visible.includes(c.key)}
                      onChange={(e) => setVisible(e.target.checked ? [...visible, c.key] : visible.filter((k) => k !== c.key))}
                    />
                    {c.label}
                  </label>
                ))}
              </fieldset>
            )}
          </div>
        </div>
      </div>

      {result.items.length === 0 ? (
        <EmptyState
          title="Keine Artikel gefunden"
          description={Object.keys(query).length ? "Passen Sie Suchbegriff oder Filter an." : "Es sind noch keine Artikel angelegt."}
          action={
            canCreate ? (
              <Button asChild>
                <Link href="/products/new">Artikel anlegen</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Table>
          <THead>
            <tr>
              {cols.map((c) => {
                const active = c.sortKey && currentSort === c.sortKey;
                const nextDir = active && currentDir === "asc" ? "desc" : "asc";
                return (
                  <TH key={c.key} aria-sort={active ? (currentDir === "asc" ? "ascending" : "descending") : undefined}>
                    {c.sortKey ? (
                      <Link href={href({ sort: c.sortKey, dir: nextDir, page: undefined })} className="inline-flex items-center gap-1 hover:text-foreground">
                        {c.label}
                        {active ? currentDir === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" /> : <ArrowUpDown className="size-3 opacity-40" />}
                      </Link>
                    ) : (
                      c.label
                    )}
                  </TH>
                );
              })}
            </tr>
          </THead>
          <TBody>
            {result.items.map((p) => (
              <TR key={p.id}>
                {cols.map((c) => (
                  <TD key={c.key}>{cell(c.key, p)}</TD>
                ))}
              </TR>
            ))}
          </TBody>
        </Table>
      )}

      {result.total > 0 && (
        <nav className="flex items-center justify-between gap-2 border-t px-3 py-2 text-sm" aria-label="Seitennavigation">
          <span className="text-muted-foreground">
            Seite {result.page} von {totalPages}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" asChild disabled={result.page <= 1}>
              {result.page > 1 ? <Link href={href({ page: String(result.page - 1) })}>Zurück</Link> : <span aria-disabled>Zurück</span>}
            </Button>
            <Button variant="outline" size="sm" asChild>
              {result.page < totalPages ? <Link href={href({ page: String(result.page + 1) })}>Weiter</Link> : <span aria-disabled className="opacity-50">Weiter</span>}
            </Button>
          </div>
        </nav>
      )}
    </div>
  );
}
