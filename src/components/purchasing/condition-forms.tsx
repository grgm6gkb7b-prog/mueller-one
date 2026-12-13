"use client";
import { Ban, Loader2, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Field, FieldError } from "@/components/inventory/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";

type Errors = Record<string, string[]>;
type Product = { id: string; label: string; unit: string; listNetPrice: string | null };

function useSubmit(url: string, onDone: () => void) {
  const [errors, setErrors] = React.useState<Errors>({});
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  async function send(body: unknown) {
    setBusy(true);
    setErrors({});
    setError(null);
    const r = await apiCall(url, { method: "POST", body });
    setBusy(false);
    if (!r.ok) {
      setErrors(r.fieldErrors);
      setError(r.message);
      return;
    }
    onDone();
  }
  return { errors, error, busy, send };
}

/** Staffelpreis oder befristeten Einkaufspreis anlegen */
function TierForm({ supplierId, products, onDone }: { supplierId: string; products: Product[]; onDone: () => void }) {
  const [v, setV] = React.useState({ productId: products[0]?.id ?? "", minQuantity: "0", netPrice: "", validFrom: "", validTo: "", note: "" });
  const { errors, error, busy, send } = useSubmit(`/api/v1/suppliers/${supplierId}/conditions`, onDone);
  const product = products.find((p) => p.id === v.productId);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <form aria-label="Staffelpreis anlegen" className="space-y-3" noValidate onSubmit={(e) => { e.preventDefault(); void send({ kind: "TIER_PRICE", ...v }); }}>
      {error && <Alert variant="danger">{error}</Alert>}
      <Field label="Artikel" htmlFor="tier-product">
        <NativeSelect id="tier-product" value={v.productId} onChange={set("productId")} aria-invalid={errors.productId ? true : undefined}>
          {products.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </NativeSelect>
        <FieldError errors={errors} name="productId" />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={`Ab Menge${product ? ` (${product.unit})` : ""}`} htmlFor="tier-min" hint="0 = jede Menge">
          <Input id="tier-min" inputMode="decimal" value={v.minQuantity} onChange={set("minQuantity")} aria-invalid={errors.minQuantity ? true : undefined} />
          <FieldError errors={errors} name="minQuantity" />
        </Field>
        <Field label="Netto-EK je Einheit (€)" htmlFor="tier-price" hint={product?.listNetPrice ? `Listen-EK netto ${Number(product.listNetPrice).toLocaleString("de-DE", { style: "currency", currency: "EUR" })}` : undefined}>
          <Input id="tier-price" inputMode="decimal" value={v.netPrice} onChange={set("netPrice")} aria-invalid={errors.netPrice ? true : undefined} />
          <FieldError errors={errors} name="netPrice" />
        </Field>
        <Field label="Gültig ab" htmlFor="tier-from" hint="Leer: sofort">
          <Input id="tier-from" type="date" value={v.validFrom} onChange={set("validFrom")} />
          <FieldError errors={errors} name="validFrom" />
        </Field>
        <Field label="Gültig bis" htmlFor="tier-to" hint="Leer: unbefristet">
          <Input id="tier-to" type="date" value={v.validTo} onChange={set("validTo")} aria-invalid={errors.validTo ? true : undefined} />
          <FieldError errors={errors} name="validTo" />
        </Field>
      </div>
      <Field label="Notiz" htmlFor="tier-note"><Textarea id="tier-note" rows={2} value={v.note} onChange={set("note")} /></Field>
      <Button type="submit" disabled={busy}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Plus className="size-4" aria-hidden />}Staffelpreis anlegen</Button>
    </form>
  );
}

/** Bonusstufe anlegen (Prozent auf das Bezugsvolumen ab Schwelle im Zeitraum) */
function BonusForm({ supplierId, onDone }: { supplierId: string; onDone: () => void }) {
  const y = new Date().getFullYear();
  const [v, setV] = React.useState({ thresholdAmount: "", percent: "", validFrom: `${y}-01-01`, validTo: `${y}-12-31`, note: "" });
  const { errors, error, busy, send } = useSubmit(`/api/v1/suppliers/${supplierId}/conditions`, onDone);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <form aria-label="Bonusstufe anlegen" className="space-y-3" noValidate onSubmit={(e) => { e.preventDefault(); void send({ kind: "BONUS", ...v }); }}>
      {error && <Alert variant="danger">{error}</Alert>}
      <p className="text-sm text-muted-foreground">Der Bonus gilt auf das gesamte Bezugsvolumen des Zeitraums, sobald die Schwelle erreicht ist. Mehrere Stufen mit demselben Zeitraum bilden eine Staffel.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Ab Bezugsvolumen netto (€)" htmlFor="bonus-threshold">
          <Input id="bonus-threshold" inputMode="decimal" value={v.thresholdAmount} onChange={set("thresholdAmount")} aria-invalid={errors.thresholdAmount ? true : undefined} />
          <FieldError errors={errors} name="thresholdAmount" />
        </Field>
        <Field label="Bonus (%)" htmlFor="bonus-percent">
          <Input id="bonus-percent" inputMode="decimal" value={v.percent} onChange={set("percent")} aria-invalid={errors.percent ? true : undefined} />
          <FieldError errors={errors} name="percent" />
        </Field>
        <Field label="Zeitraum von" htmlFor="bonus-from">
          <Input id="bonus-from" type="date" value={v.validFrom} onChange={set("validFrom")} aria-invalid={errors.validFrom ? true : undefined} />
          <FieldError errors={errors} name="validFrom" />
        </Field>
        <Field label="Zeitraum bis" htmlFor="bonus-to">
          <Input id="bonus-to" type="date" value={v.validTo} onChange={set("validTo")} aria-invalid={errors.validTo ? true : undefined} />
          <FieldError errors={errors} name="validTo" />
        </Field>
      </div>
      <Field label="Notiz" htmlFor="bonus-note"><Textarea id="bonus-note" rows={2} value={v.note} onChange={set("note")} /></Field>
      <Button type="submit" disabled={busy}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Plus className="size-4" aria-hidden />}Bonusstufe anlegen</Button>
    </form>
  );
}

export function ConditionCreateDialog({ supplierId, kind, products }: { supplierId: string; kind: "TIER_PRICE" | "BONUS"; products: Product[] }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const label = kind === "TIER_PRICE" ? "Staffelpreis" : "Bonusstufe";
  const done = () => {
    setOpen(false);
    router.refresh();
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={kind === "TIER_PRICE" && products.length === 0}><Plus className="size-4" aria-hidden />{label}</Button>
      </DialogTrigger>
      <DialogContent title={`${label} anlegen`} className="max-w-xl">
        <div className="p-5">{kind === "TIER_PRICE" ? <TierForm supplierId={supplierId} products={products} onDone={done} /> : <BonusForm supplierId={supplierId} onDone={done} />}</div>
      </DialogContent>
    </Dialog>
  );
}

export function ConditionEndDialog({ supplierId, conditionId, label }: { supplierId: string; conditionId: string; label: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const { errors, error, busy, send } = useSubmit(`/api/v1/suppliers/${supplierId}/conditions/${conditionId}/end`, () => {
    setOpen(false);
    router.refresh();
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`${label} beenden`}><Ban className="size-4" aria-hidden />Beenden</Button>
      </DialogTrigger>
      <DialogContent title={`${label} beenden`} className="max-w-md">
        <form className="space-y-3 p-5" noValidate onSubmit={(e) => { e.preventDefault(); void send({ reason }); }}>
          <p className="text-sm text-muted-foreground">Eine beendete Kondition gilt ab sofort nicht mehr und bleibt zur Nachvollziehbarkeit sichtbar. Bereits angelegte Bestellungen behalten ihren Preis.</p>
          {error && <Alert variant="danger">{error}</Alert>}
          <Field label="Grund" htmlFor={`end-${conditionId}`}>
            <Input id={`end-${conditionId}`} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={errors.reason ? true : undefined} />
            <FieldError errors={errors} name="reason" />
          </Field>
          <Button type="submit" variant="danger" disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}Beenden</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
