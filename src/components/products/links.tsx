"use client";

import { Loader2, Plus, Save, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Field, FieldError, ProductSelect, type PickedProduct } from "@/components/inventory/shared";
import { StatusBadge } from "@/components/products/badges";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/feedback";
import { Input, NativeSelect } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";
import type { LinkedProduct, ProductLinks } from "@/modules/products/relations";

type Errors = Record<string, string[]>;

const formatAttributes = (a: Record<string, string>) => Object.entries(a).map(([k, v]) => `${k}: ${v}`).join("; ");
function parseAttributes(text: string): Record<string, string> {
  return Object.fromEntries(
    text
      .split(/[;\n]/)
      .map((p) => p.split(/[:=]/))
      .filter((p) => p.length >= 2)
      .map(([k, ...v]) => [k!.trim(), v.join(":").trim()])
      .filter(([k, v]) => k && v),
  );
}

function useAction() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [errors, setErrors] = React.useState<Errors>({});
  const [error, setError] = React.useState<string | null>(null);
  async function run(url: string, init: { method?: string; body?: unknown }) {
    setBusy(true);
    setErrors({});
    setError(null);
    const r = await apiCall<ProductLinks>(url, init);
    setBusy(false);
    if (!r.ok) {
      setErrors(r.fieldErrors);
      setError(r.message);
      return false;
    }
    router.refresh();
    return true;
  }
  return { busy, errors, error, run };
}

function ProductLink({ p }: { p: LinkedProduct }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Link href={`/products/${p.id}`} className="font-mono text-xs hover:underline">{p.articleNumber}</Link>
      <span>{p.name}</span>
      {p.status !== "ACTIVE" && <StatusBadge status={p.status} />}
    </span>
  );
}

function RemoveButton({ label, url }: { label: string; url: string }) {
  const { busy, error, run } = useAction();
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button size="sm" variant="ghost" aria-label={label} title={label} disabled={busy} onClick={() => run(url, { method: "DELETE" })}>
        {busy ? <Loader2 className="animate-spin" /> : <X />}
      </Button>
      {error && <span className="text-xs text-danger">{error}</span>}
    </span>
  );
}

function AttributeEditor({ productId, variant }: { productId: string; variant: LinkedProduct & { attributes: Record<string, string> } }) {
  const [text, setText] = React.useState(formatAttributes(variant.attributes));
  const { busy, error, run } = useAction();
  const changed = text !== formatAttributes(variant.attributes);
  return (
    <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); run(`/api/v1/products/${productId}/variants/${variant.id}`, { method: "PATCH", body: { attributes: parseAttributes(text) } }); }}>
      <Input aria-label={`Merkmale von ${variant.articleNumber}`} value={text} onChange={(e) => setText(e.target.value)} placeholder="Farbe: Anthrazit; Länge: 2,5 m" className="h-8 min-w-48 flex-1" />
      {changed && <Button size="sm" variant="outline" type="submit" disabled={busy} aria-label={`Merkmale von ${variant.articleNumber} speichern`}>{busy ? <Loader2 className="animate-spin" /> : <Save />}</Button>}
      {error && <span className="w-full text-xs text-danger">{error}</span>}
    </form>
  );
}

function AddVariantForm({ productId }: { productId: string }) {
  const [p, setP] = React.useState<PickedProduct | null>(null);
  const [text, setText] = React.useState("");
  const { busy, errors, error, run } = useAction();
  return (
    <form
      aria-label="Variante zuordnen"
      className="space-y-3 border-t pt-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run(`/api/v1/products/${productId}/variants`, { body: { variantProductId: p?.id ?? "", attributes: parseAttributes(text) } })) {
          setP(null);
          setText("");
        }
      }}
    >
      <ProductSelect id="variant-product" label="Artikel als Variante zuordnen" value={p} onChange={setP} />
      <FieldError errors={errors} name="variantProductId" />
      <Field label="Merkmale" htmlFor="variant-attrs" hint="Merkmal: Wert, mehrere mit Semikolon getrennt">
        <Input id="variant-attrs" value={text} onChange={(e) => setText(e.target.value)} placeholder="Farbe: Anthrazit; Länge: 2,5 m" />
        <FieldError errors={errors} name="attributes" />
      </Field>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" variant="outline" disabled={busy || !p}>{busy ? <Loader2 className="animate-spin" /> : <Plus />} Variante zuordnen</Button>
    </form>
  );
}

function AddRelationForm({ productId, hasReplacement }: { productId: string; hasReplacement: boolean }) {
  const [p, setP] = React.useState<PickedProduct | null>(null);
  const [type, setType] = React.useState(hasReplacement ? "ALTERNATIVE" : "REPLACEMENT");
  const { busy, errors, error, run } = useAction();
  return (
    <form
      aria-label="Bezug hinzufügen"
      className="space-y-3 border-t pt-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run(`/api/v1/products/${productId}/relations`, { body: { relatedProductId: p?.id ?? "", type } })) setP(null);
      }}
    >
      <Field label="Art" htmlFor="relation-type">
        <NativeSelect id="relation-type" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="REPLACEMENT" disabled={hasReplacement}>Ersatzartikel (Nachfolger)</option>
          <option value="ALTERNATIVE">Alternativartikel</option>
          <option value="ACCESSORY">Zubehör</option>
        </NativeSelect>
        <FieldError errors={errors} name="type" />
      </Field>
      <ProductSelect id="relation-product" label="Artikel" value={p} onChange={setP} />
      <FieldError errors={errors} name="relatedProductId" />
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" variant="outline" disabled={busy || !p}>{busy ? <Loader2 className="animate-spin" /> : <Plus />} Bezug hinzufügen</Button>
    </form>
  );
}

function List({ title, items, empty, remove }: { title: string; items: (LinkedProduct & { relationId: string })[]; empty?: string; remove?: (r: LinkedProduct & { relationId: string }) => { label: string; url: string } | null }) {
  if (!items.length && !empty) return null;
  return (
    <div className="space-y-1">
      <h3 className="text-sm text-muted-foreground">{title}</h3>
      {items.length === 0 ? (
        <p className="text-sm">{empty}</p>
      ) : (
        <ul className="divide-y text-sm">
          {items.map((r) => {
            const rm = remove?.(r);
            return (
              <li key={r.relationId} className="flex items-center justify-between gap-2 py-1.5">
                <ProductLink p={r} />
                {rm && <RemoveButton {...rm} />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function ProductLinksPanel({ productId, links, canEdit }: { productId: string; links: ProductLinks; canEdit: boolean }) {
  const rel = (r: LinkedProduct & { relationId: string }) => (canEdit ? { label: `Bezug zu ${r.articleNumber} entfernen`, url: `/api/v1/products/${productId}/relations/${r.relationId}` } : null);
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card className="h-fit">
        <CardHeader><CardTitle>Varianten</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          {links.parent ? (
            <>
              <div className="space-y-1 text-sm">
                <p className="text-muted-foreground">Variante von</p>
                <ProductLink p={links.parent} />
                {Object.keys(links.parent.attributes).length > 0 && <p>Merkmale: {formatAttributes(links.parent.attributes)}</p>}
              </div>
              {links.siblings.length > 0 && (
                <div className="space-y-1">
                  <h3 className="text-sm text-muted-foreground">Weitere Varianten</h3>
                  <ul className="divide-y text-sm">
                    {links.siblings.map((s) => (
                      <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                        <ProductLink p={s} />
                        <span className="text-muted-foreground">{formatAttributes(s.attributes)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-xs text-muted-foreground">Varianten werden beim Hauptartikel gepflegt.</p>
            </>
          ) : (
            <>
              {links.variants.length === 0 ? (
                <p className="text-sm text-muted-foreground">Keine Varianten. Varianten sind eigene Artikel (eigene Nummer, eigener Bestand und Preis), die hier einem Hauptartikel zugeordnet werden.</p>
              ) : (
                <ul className="divide-y text-sm" aria-label="Varianten">
                  {links.variants.map((v) => (
                    <li key={v.id} className="space-y-1.5 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <ProductLink p={v} />
                        {canEdit && <RemoveButton label={`Variante ${v.articleNumber} lösen`} url={`/api/v1/products/${productId}/variants/${v.id}`} />}
                      </div>
                      {canEdit ? <AttributeEditor productId={productId} variant={v} /> : <p className="text-muted-foreground">{formatAttributes(v.attributes) || "keine Merkmale"}</p>}
                    </li>
                  ))}
                </ul>
              )}
              {canEdit && <AddVariantForm productId={productId} />}
            </>
          )}
        </CardContent>
      </Card>
      <Card className="h-fit">
        <CardHeader><CardTitle>Ersatz, Alternativen und Zubehör</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <List title="Ersatzartikel (Nachfolger)" items={links.replacement ? [links.replacement] : []} empty="Kein Ersatzartikel" remove={rel} />
          <List title="Ersatz für" items={links.replaces} remove={rel} />
          <List title="Alternativartikel" items={links.alternatives} empty="Keine Alternativen" remove={rel} />
          <List title="Zubehör" items={links.accessories} empty="Kein Zubehör" remove={rel} />
          <List title="Zubehör zu" items={links.accessoryOf} remove={rel} />
          {canEdit && <AddRelationForm productId={productId} hasReplacement={Boolean(links.replacement)} />}
        </CardContent>
      </Card>
    </div>
  );
}
