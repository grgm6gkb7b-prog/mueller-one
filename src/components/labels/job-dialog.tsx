"use client";
import { Loader2, Plus, Search, X } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";

export type PickedProduct = { id: string; articleNumber: string; name: string };
type Option = { id: string; label: string };

/**
 * Artikelsuche für Etiketten: Suchbegriff oder Barcode (Scanner schließt mit Enter ab;
 * ein exakter Treffer wird direkt übernommen).
 */
export function ProductPicker({ picked, onChange }: { picked: PickedProduct[]; onChange: (p: PickedProduct[]) => void }) {
  const [q, setQ] = React.useState("");
  const [hits, setHits] = React.useState<PickedProduct[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const add = (p: PickedProduct) => {
    if (!picked.some((x) => x.id === p.id)) onChange([...picked, p]);
  };

  async function search(e?: React.FormEvent) {
    e?.preventDefault();
    const term = q.trim();
    if (!term) return;
    setBusy(true);
    setError(null);
    const r = await apiCall<{ items: PickedProduct[]; exactMatchId: string | null }>(`/api/v1/products?pageSize=10&q=${encodeURIComponent(term)}`);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    const exact = r.data.exactMatchId ? r.data.items.find((i) => i.id === r.data.exactMatchId) : undefined;
    if (exact) {
      add({ id: exact.id, articleNumber: exact.articleNumber, name: exact.name });
      setQ("");
      setHits([]);
    } else {
      setHits(r.data.items.map((i) => ({ id: i.id, articleNumber: i.articleNumber, name: i.name })));
      if (!r.data.items.length) setError("Kein Artikel gefunden.");
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input
          aria-label="Artikel suchen oder Barcode scannen"
          placeholder="Artikelnummer, Name oder Barcode scannen"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") search(e);
          }}
        />
        <Button type="button" variant="outline" onClick={() => search()} disabled={busy || !q.trim()}>
          {busy ? <Loader2 className="animate-spin" /> : <Search />} Suchen
        </Button>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      {hits.length > 0 && (
        <ul className="max-h-48 overflow-auto rounded-md border text-sm">
          {hits.map((h) => (
            <li key={h.id}>
              <button type="button" className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-muted disabled:opacity-50" onClick={() => add(h)} disabled={picked.some((p) => p.id === h.id)}>
                <Plus className="size-3.5" /> <span className="font-mono text-xs">{h.articleNumber}</span> {h.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      {picked.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Ausgewählte Artikel">
          {picked.map((p) => (
            <li key={p.id} className="flex items-center gap-1 rounded-full border bg-muted px-2 py-0.5 text-xs">
              <span className="font-mono">{p.articleNumber}</span> {p.name}
              <button type="button" aria-label={`${p.name} entfernen`} className="rounded p-0.5 hover:bg-card" onClick={() => onChange(picked.filter((x) => x.id !== p.id))}>
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Neuen Druckauftrag anlegen (Artikel und/oder ganze Warengruppe) */
export function NewJobDialog({
  templates,
  priceLists,
  categories,
  defaultTemplateId,
  preselected,
}: {
  templates: Option[];
  priceLists: Option[];
  categories: Option[];
  defaultTemplateId: string | null;
  preselected: PickedProduct | null;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(preselected !== null);
  const [title, setTitle] = React.useState("");
  const [templateId, setTemplateId] = React.useState(defaultTemplateId ?? templates[0]?.id ?? "");
  const [priceListId, setPriceListId] = React.useState(priceLists[0]?.id ?? "");
  const [categoryId, setCategoryId] = React.useState("");
  const [quantity, setQuantity] = React.useState("1");
  const [picked, setPicked] = React.useState<PickedProduct[]>(preselected ? [preselected] : []);
  const [errors, setErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setErrors({});
    const r = await apiCall<{ id: string; added: number; skipped: string[] }>("/api/v1/labels/jobs", {
      body: { title, templateId, priceListId, categoryId: categoryId || null, productIds: picked.map((p) => p.id), quantity },
    });
    setBusy(false);
    if (!r.ok) {
      setErrors(r.fieldErrors);
      return setError(r.message);
    }
    const qs = r.data.skipped.length ? `?skipped=${encodeURIComponent(r.data.skipped.join(","))}` : "";
    router.push(`/labels/jobs/${r.data.id}${qs}`);
  }

  if (!templates.length) {
    return <p className="text-sm text-muted-foreground">Bitte zuerst eine aktive Etikettenvorlage anlegen.</p>;
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="accent"><Plus /> Neuer Druckauftrag</Button>
      </DialogTrigger>
      <DialogContent title="Neuer Druckauftrag" description="Etiketten mit dem aktuell gültigen Preis der gewählten Preisliste." className="max-w-2xl">
        <form onSubmit={submit} className="space-y-4 px-5 pb-5 pt-2">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="job-template">Vorlage</Label>
              <NativeSelect id="job-template" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                {templates.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </NativeSelect>
              {errors.templateId && <p className="text-xs text-danger">{errors.templateId.join(" ")}</p>}
            </div>
            <div className="space-y-1">
              <Label htmlFor="job-list">Preisliste</Label>
              <NativeSelect id="job-list" value={priceListId} onChange={(e) => setPriceListId(e.target.value)}>
                {priceLists.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </NativeSelect>
              {errors.priceListId && <p className="text-xs text-danger">{errors.priceListId.join(" ")}</p>}
            </div>
            <div className="space-y-1">
              <Label htmlFor="job-title">Bezeichnung (optional)</Label>
              <Input id="job-title" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="z. B. Gang 4 neu auszeichnen" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="job-qty">Etiketten je Artikel</Label>
              <Input id="job-qty" type="number" min={1} max={500} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
              {errors.quantity && <p className="text-xs text-danger">{errors.quantity.join(" ")}</p>}
            </div>
          </div>
          <div className="space-y-1">
            <Label>Artikel</Label>
            <ProductPicker picked={picked} onChange={setPicked} />
            {errors.productIds && <p className="text-xs text-danger">{errors.productIds.join(" ")}</p>}
          </div>
          <div className="space-y-1">
            <Label htmlFor="job-cat">oder ganze Warengruppe (inkl. Untergruppen, aktive Artikel)</Label>
            <NativeSelect id="job-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">– keine –</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </NativeSelect>
            {errors.categoryId && <p className="text-xs text-danger">{errors.categoryId.join(" ")}</p>}
          </div>
          {error && <Alert variant="danger">{error}</Alert>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Abbrechen</Button>
            <Button type="submit" variant="accent" disabled={busy || (!picked.length && !categoryId)}>
              {busy && <Loader2 className="animate-spin" />} Auftrag anlegen
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
