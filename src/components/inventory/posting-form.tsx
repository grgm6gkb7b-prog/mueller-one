"use client";
import { Loader2, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";
import { BUCKET_LABELS, MANUAL_POSTING_HINTS, MANUAL_POSTING_TYPES, POSTING_TYPE_LABELS, REASON_REQUIRED, type ManualPostingType } from "@/modules/inventory/labels";
import { Field, FieldError, newKey, ProductSelect, type Option, type PickedProduct } from "./shared";

const BUCKET_OPTIONS = (["UNRESTRICTED", "BLOCKED", "DAMAGED"] as const).map((b) => ({ id: b, label: BUCKET_LABELS[b] }));
const INCOMING: ManualPostingType[] = ["OPENING_BALANCE", "CUSTOMER_RETURN"];
const OUTGOING: ManualPostingType[] = ["SALE", "SUPPLIER_RETURN", "WRITE_OFF", "BREAKAGE", "THEFT"];

type Result = { postingId: string; replayed: boolean; warnings: { message: string }[] };

/** Manuelle Bestandsbuchung. Jeder Vorgang trägt einen eigenen Idempotenzschlüssel. */
export function PostingForm({ locations, initialProduct, initialType }: { locations: Option[]; initialProduct: PickedProduct | null; initialType?: ManualPostingType }) {
  const router = useRouter();
  const [type, setType] = React.useState<ManualPostingType>(initialType ?? "TRANSFER");
  const [product, setProduct] = React.useState<PickedProduct | null>(initialProduct);
  const [locationId, setLocationId] = React.useState(locations[0]?.id ?? "");
  const [toLocationId, setToLocationId] = React.useState(locations[1]?.id ?? "");
  const [quantity, setQuantity] = React.useState("");
  const [fromBucket, setFromBucket] = React.useState("UNRESTRICTED");
  const [toBucket, setToBucket] = React.useState(type === "STATUS_CHANGE" ? "BLOCKED" : "UNRESTRICTED");
  const [targets, setTargets] = React.useState<{ product: PickedProduct | null; quantity: string }[]>([{ product: null, quantity: "" }]);
  const [reason, setReason] = React.useState("");
  const [note, setNote] = React.useState("");
  const [key, setKey] = React.useState(newKey);
  const [busy, setBusy] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<Result | null>(null);

  const conversion = type === "PACK_CONVERSION" || type === "DISPLAY_BREAKDOWN";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setError(null);
    setResult(null);
    const body: Record<string, unknown> = { idempotencyKey: key, type, productId: product?.id ?? "", locationId, quantity, reason, note };
    if (INCOMING.includes(type)) body.toBucket = toBucket;
    if (OUTGOING.includes(type)) body.fromBucket = fromBucket;
    if (type === "TRANSFER") Object.assign(body, { toLocationId, bucket: fromBucket });
    if (type === "STATUS_CHANGE") Object.assign(body, { fromBucket, toBucket });
    if (conversion) body.targets = targets.map((t) => ({ productId: t.product?.id ?? "", quantity: t.quantity }));
    const r = await apiCall<Result>("/api/v1/inventory/postings", { body });
    setBusy(false);
    if (!r.ok) {
      setErrors(r.fieldErrors);
      setError(r.message);
      return;
    }
    setResult(r.data);
    setKey(newKey());
    setQuantity("");
    setReason("");
    setNote("");
    router.refresh();
  }

  const locSelect = (id: string, value: string, set: (v: string) => void) => (
    <NativeSelect id={id} value={value} onChange={(e) => set(e.target.value)}>
      {locations.map((l) => (
        <option key={l.id} value={l.id}>{l.label}</option>
      ))}
    </NativeSelect>
  );
  const bucketSelect = (id: string, value: string, set: (v: string) => void) => (
    <NativeSelect id={id} value={value} onChange={(e) => set(e.target.value)}>
      {BUCKET_OPTIONS.map((b) => (
        <option key={b.id} value={b.id}>{b.label}</option>
      ))}
    </NativeSelect>
  );

  return (
    <form onSubmit={submit} className="space-y-4" aria-label="Bestandsbuchung erfassen">
      <Field label="Buchungsart" htmlFor="pt-type" hint={MANUAL_POSTING_HINTS[type]}>
        <NativeSelect id="pt-type" value={type} onChange={(e) => { setType(e.target.value as ManualPostingType); setResult(null); setKey(newKey()); }}>
          {MANUAL_POSTING_TYPES.map((t) => (
            <option key={t} value={t}>{POSTING_TYPE_LABELS[t]}</option>
          ))}
        </NativeSelect>
      </Field>
      <Field label={conversion ? "Ausgangsartikel" : "Artikel"} htmlFor="pt-product">
        <ProductSelect id="pt-product" value={product} onChange={setProduct} />
        <FieldError errors={errors} name="productId" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={type === "TRANSFER" ? "Von Lagerplatz" : "Lagerplatz"} htmlFor="pt-loc">
          {locSelect("pt-loc", locationId, setLocationId)}
          <FieldError errors={errors} name="locationId" />
        </Field>
        {type === "TRANSFER" && (
          <Field label="Nach Lagerplatz" htmlFor="pt-to">
            {locSelect("pt-to", toLocationId, setToLocationId)}
            <FieldError errors={errors} name="toLocationId" />
          </Field>
        )}
        <Field label="Menge (Basiseinheit)" htmlFor="pt-qty">
          <Input id="pt-qty" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} aria-invalid={!!errors.quantity} />
          <FieldError errors={errors} name="quantity" />
        </Field>
        {(OUTGOING.includes(type) || type === "TRANSFER" || type === "STATUS_CHANGE") && (
          <Field label={type === "STATUS_CHANGE" ? "Von Bestandsart" : "Bestandsart"} htmlFor="pt-from">
            {bucketSelect("pt-from", fromBucket, setFromBucket)}
          </Field>
        )}
        {(INCOMING.includes(type) || type === "STATUS_CHANGE") && (
          <Field label={type === "STATUS_CHANGE" ? "Nach Bestandsart" : "Einbuchen als"} htmlFor="pt-tob">
            {bucketSelect("pt-tob", toBucket, setToBucket)}
            <FieldError errors={errors} name="toBucket" />
          </Field>
        )}
      </div>
      {conversion && (
        <fieldset className="space-y-2 rounded-md border p-3">
          <legend className="px-1 text-sm font-medium">Zielartikel</legend>
          {targets.map((t, i) => (
            <div key={i} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_8rem_auto]">
              <ProductSelect label={`Zielartikel ${i + 1}`} value={t.product} onChange={(p) => setTargets(targets.map((x, j) => (j === i ? { ...x, product: p } : x)))} />
              <Input aria-label={`Menge Zielartikel ${i + 1}`} inputMode="decimal" placeholder="Menge" value={t.quantity} onChange={(e) => setTargets(targets.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} />
              <Button type="button" variant="ghost" size="icon" aria-label="Zielartikel entfernen" onClick={() => setTargets(targets.filter((_, j) => j !== i))} disabled={targets.length === 1}>
                <Trash2 />
              </Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" onClick={() => setTargets([...targets, { product: null, quantity: "" }])}>
            <Plus /> Zielartikel
          </Button>
          <FieldError errors={errors} name="targets" />
        </fieldset>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={REASON_REQUIRED.includes(type) ? "Grund (Pflicht)" : "Grund"} htmlFor="pt-reason">
          <Input id="pt-reason" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={!!errors.reason} />
          <FieldError errors={errors} name="reason" />
        </Field>
        <Field label="Notiz" htmlFor="pt-note">
          <Textarea id="pt-note" rows={1} className="min-h-9" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      {error && <Alert variant="danger" title="Nicht gebucht">{error}</Alert>}
      {result && (
        <Alert variant={result.warnings.length ? "warning" : "success"} title={result.replayed ? "Bereits gebucht (keine Doppelbuchung)" : "Gebucht"}>
          {result.warnings.map((w, i) => (
            <p key={i}>{w.message}</p>
          ))}
          {product && <Link className="underline" href={`/inventory/${product.id}`}>Bestand des Artikels anzeigen</Link>}
        </Alert>
      )}
      <Button type="submit" variant="accent" size="lg" disabled={busy}>
        {busy && <Loader2 className="animate-spin" />} Buchen
      </Button>
    </form>
  );
}
