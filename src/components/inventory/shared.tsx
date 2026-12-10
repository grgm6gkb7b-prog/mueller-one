"use client";
import { Loader2, Search, X } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";

/** Neuer Idempotenzschlüssel je Vorgang: Doppelklick oder Wiederholung bucht nicht doppelt. */
export function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export type Option = { id: string; label: string };
export type PickedProduct = { id: string; articleNumber: string; name: string };

/** Einzelauswahl eines Artikels: Suche oder Scan (Scanner schließt mit Enter ab, exakter Treffer wird übernommen). */
export function ProductSelect({ value, onChange, label = "Artikel", id }: { value: PickedProduct | null; onChange: (p: PickedProduct | null) => void; label?: string; id?: string }) {
  const [q, setQ] = React.useState("");
  const [hits, setHits] = React.useState<PickedProduct[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function search() {
    const term = q.trim();
    if (!term) return;
    setBusy(true);
    setError(null);
    const r = await apiCall<{ items: PickedProduct[]; exactMatchId: string | null }>(`/api/v1/products?pageSize=8&q=${encodeURIComponent(term)}`);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    const exact = r.data.exactMatchId ? r.data.items.find((i) => i.id === r.data.exactMatchId) : r.data.items.length === 1 ? r.data.items[0] : undefined;
    if (exact) {
      onChange({ id: exact.id, articleNumber: exact.articleNumber, name: exact.name });
      setQ("");
      setHits([]);
    } else {
      setHits(r.data.items.map((i) => ({ id: i.id, articleNumber: i.articleNumber, name: i.name })));
      if (!r.data.items.length) setError("Kein Artikel gefunden.");
    }
  }

  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/50 px-3 py-2 text-sm">
        <span>
          <span className="font-mono text-xs">{value.articleNumber}</span> {value.name}
        </span>
        <button type="button" className="rounded p-1 hover:bg-card" aria-label={`${label} ändern`} onClick={() => onChange(null)}>
          <X className="size-4" />
        </button>
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      <div className="flex gap-2">
        <Input
          id={id}
          aria-label={`${label} suchen oder Barcode scannen`}
          placeholder="Artikelnummer, Name oder Barcode scannen"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              search();
            }
          }}
        />
        <Button type="button" variant="outline" onClick={search} disabled={busy || !q.trim()}>
          {busy ? <Loader2 className="animate-spin" /> : <Search />} Suchen
        </Button>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      {hits.length > 0 && (
        <ul className="max-h-48 overflow-auto rounded-md border text-sm">
          {hits.map((h) => (
            <li key={h.id}>
              <button type="button" className="w-full px-3 py-1.5 text-left hover:bg-muted" onClick={() => { onChange(h); setHits([]); setQ(""); }}>
                <span className="font-mono text-xs">{h.articleNumber}</span> {h.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function FieldError({ errors, name }: { errors: Record<string, string[]>; name: string }) {
  const e = errors[name];
  return e?.length ? <p className="text-xs text-danger">{e.join(" ")}</p> : null;
}

export function Field({ label, htmlFor, children, hint }: { label: string; htmlFor?: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="text-sm font-medium">{label}</label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
