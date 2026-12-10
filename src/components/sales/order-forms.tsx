"use client";
import { CheckCircle2, FileText, Loader2, PackageCheck, Pencil, Plus, RotateCcw, ShoppingCart, Trash2, Lock, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Field, FieldError, newKey, ProductSelect, type PickedProduct } from "@/components/inventory/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";
import { DOCUMENT_TYPES, FULFILLMENT_LABELS, type DocumentType } from "@/modules/sales/labels";
import type { SalesItemView } from "@/modules/sales/orders";
import { CustomerSelect, type PickedCustomer } from "./customer-forms";

type Errors = Record<string, string[]>;

function useSubmit() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [errors, setErrors] = React.useState<Errors>({});
  const [error, setError] = React.useState<string | null>(null);
  async function run<T>(url: string, init: { method?: string; body?: unknown }, onOk?: (data: T) => void) {
    setBusy(true);
    setErrors({});
    setError(null);
    const r = await apiCall<T>(url, init);
    setBusy(false);
    if (!r.ok) {
      setErrors(r.fieldErrors);
      setError(r.message);
      return false;
    }
    if (onOk) onOk(r.data);
    else router.refresh();
    return true;
  }
  return { busy, errors, error, run, router };
}

const de = (v: string, digits = 3) => Number(v).toLocaleString("de-DE", { maximumFractionDigits: digits, useGrouping: false });

/** Neues Angebot bzw. neuen Auftrag anlegen */
export function SalesOrderCreateForm({ canCreateCustomer, initialCustomer }: { canCreateCustomer: boolean; initialCustomer?: PickedCustomer | null }) {
  const { busy, errors, error, run, router } = useSubmit();
  const [customer, setCustomer] = React.useState<PickedCustomer | null>(initialCustomer ?? null);
  const [v, setV] = React.useState({ kind: "ORDER", fulfillment: "PICKUP", requestedDate: "", customerReference: "" });
  return (
    <form
      aria-label="Auftrag anlegen"
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        run<{ id: string }>("/api/v1/customer-orders", { body: { ...v, customerId: customer?.id ?? "" } }, (d) => router.push(`/orders/${d.id}`));
      }}
    >
      <fieldset className="flex gap-4 text-sm">
        <legend className="sr-only">Belegart</legend>
        {(["ORDER", "QUOTE"] as const).map((k) => (
          <label key={k} className="flex items-center gap-1.5">
            <input type="radio" name="kind" value={k} checked={v.kind === k} onChange={() => setV({ ...v, kind: k })} /> {k === "ORDER" ? "Auftrag" : "Angebot"}
          </label>
        ))}
      </fieldset>
      <Field label="Kunde" htmlFor="so-customer">
        <CustomerSelect id="so-customer" value={customer} onChange={setCustomer} canCreate={canCreateCustomer} />
        <FieldError errors={errors} name="customerId" />
      </Field>
      <Field label="Abholung oder Lieferung" htmlFor="so-fulfillment">
        <NativeSelect id="so-fulfillment" value={v.fulfillment} onChange={(e) => setV({ ...v, fulfillment: e.target.value })}>
          {Object.entries(FULFILLMENT_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </NativeSelect>
      </Field>
      <Field label="Wunschtermin (optional)" htmlFor="so-date">
        <Input id="so-date" type="date" value={v.requestedDate} onChange={(e) => setV({ ...v, requestedDate: e.target.value })} />
        <FieldError errors={errors} name="requestedDate" />
      </Field>
      <Field label="Kundenzeichen / Baustelle (optional)" htmlFor="so-ref">
        <Input id="so-ref" value={v.customerReference} onChange={(e) => setV({ ...v, customerReference: e.target.value })} maxLength={100} />
      </Field>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" variant="accent" disabled={busy || !customer}>{busy ? <Loader2 className="animate-spin" /> : <Plus />} {v.kind === "QUOTE" ? "Angebot anlegen" : "Auftrag anlegen"}</Button>
    </form>
  );
}

type Header = {
  customer: PickedCustomer;
  fulfillment: "PICKUP" | "DELIVERY";
  requestedDate: string | null;
  quoteValidUntil: string | null;
  deliveryAddress: string | null;
  customerReference: string | null;
  note: string | null;
  internalNote: string | null;
};

/** Kopfdaten bearbeiten (Kunde nur bis zur Bestätigung) */
export function SalesHeaderForm({ orderId, version, initial, isQuote, customerLocked, canCreateCustomer }: { orderId: string; version: number; initial: Header; isQuote: boolean; customerLocked: boolean; canCreateCustomer: boolean }) {
  const { busy, errors, error, run } = useSubmit();
  const [open, setOpen] = React.useState(false);
  const [customer, setCustomer] = React.useState<PickedCustomer | null>(initial.customer);
  const [v, setV] = React.useState({
    fulfillment: initial.fulfillment,
    requestedDate: initial.requestedDate ?? "",
    quoteValidUntil: initial.quoteValidUntil ?? "",
    deliveryAddress: initial.deliveryAddress ?? "",
    customerReference: initial.customerReference ?? "",
    note: initial.note ?? "",
    internalNote: initial.internalNote ?? "",
  });
  const p = `soh-${orderId}`;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline"><Pencil /> Kopfdaten</Button>
      </DialogTrigger>
      <DialogContent title="Kopfdaten" description="Kunde, Termin, Abholung oder Lieferung und Hinweise." className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <form
          className="space-y-3 px-5 pb-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(`/api/v1/customer-orders/${orderId}`, { method: "PATCH", body: { ...v, customerId: customer?.id ?? "", version } })) setOpen(false);
          }}
        >
          <Field label="Kunde" htmlFor={`${p}-customer`}>
            {customerLocked ? <p className="text-sm">{initial.customer.customerNumber} {initial.customer.name} <span className="text-muted-foreground">(nach der Bestätigung nicht mehr änderbar)</span></p> : <CustomerSelect id={`${p}-customer`} value={customer} onChange={setCustomer} canCreate={canCreateCustomer} />}
            <FieldError errors={errors} name="customerId" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Abholung oder Lieferung" htmlFor={`${p}-ful`}>
              <NativeSelect id={`${p}-ful`} value={v.fulfillment} onChange={(e) => setV({ ...v, fulfillment: e.target.value as Header["fulfillment"] })}>
                {Object.entries(FULFILLMENT_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </NativeSelect>
            </Field>
            <Field label="Wunschtermin" htmlFor={`${p}-date`}>
              <Input id={`${p}-date`} type="date" value={v.requestedDate} onChange={(e) => setV({ ...v, requestedDate: e.target.value })} />
              <FieldError errors={errors} name="requestedDate" />
            </Field>
            {isQuote && (
              <Field label="Angebot gültig bis" htmlFor={`${p}-valid`}>
                <Input id={`${p}-valid`} type="date" value={v.quoteValidUntil} onChange={(e) => setV({ ...v, quoteValidUntil: e.target.value })} />
                <FieldError errors={errors} name="quoteValidUntil" />
              </Field>
            )}
            <Field label="Kundenzeichen / Baustelle" htmlFor={`${p}-ref`}>
              <Input id={`${p}-ref`} value={v.customerReference} onChange={(e) => setV({ ...v, customerReference: e.target.value })} maxLength={100} />
            </Field>
          </div>
          {v.fulfillment === "DELIVERY" && (
            <Field label="Lieferanschrift" htmlFor={`${p}-addr`} hint="Leer: Anschrift des Kunden">
              <Textarea id={`${p}-addr`} rows={3} value={v.deliveryAddress} onChange={(e) => setV({ ...v, deliveryAddress: e.target.value })} maxLength={500} />
              <FieldError errors={errors} name="deliveryAddress" />
            </Field>
          )}
          <Field label="Hinweis für den Kunden (steht auf den Belegen)" htmlFor={`${p}-note`}>
            <Textarea id={`${p}-note`} rows={2} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} maxLength={1000} />
          </Field>
          <Field label="Interne Notiz (nicht auf den Belegen)" htmlFor={`${p}-int`}>
            <Textarea id={`${p}-int`} rows={2} value={v.internalNote} onChange={(e) => setV({ ...v, internalNote: e.target.value })} maxLength={1000} />
          </Field>
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Speichern</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Position hinzufügen: Preis aus dem Regal, optional Rabatt oder abweichender Preis */
export function SalesAddItemForm({ orderId }: { orderId: string }) {
  const { busy, errors, error, run } = useSubmit();
  const [product, setProduct] = React.useState<PickedProduct | null>(null);
  const [v, setV] = React.useState({ quantity: "1", unitPrice: "", discountPercent: "" });
  return (
    <form
      aria-label="Position hinzufügen"
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!product) return;
        if (await run(`/api/v1/customer-orders/${orderId}/items`, { body: { productId: product.id, ...v } })) {
          setProduct(null);
          setV({ quantity: "1", unitPrice: "", discountPercent: "" });
        }
      }}
    >
      <Field label="Artikel">
        <ProductSelect value={product} onChange={setProduct} id="so-add-product" />
        <FieldError errors={errors} name="productId" />
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Menge" htmlFor="so-add-qty" hint="in Basiseinheit">
          <Input id="so-add-qty" inputMode="decimal" value={v.quantity} onChange={(e) => setV({ ...v, quantity: e.target.value })} />
          <FieldError errors={errors} name="quantity" />
        </Field>
        <Field label="Preis brutto" htmlFor="so-add-price" hint="leer = Regalpreis">
          <Input id="so-add-price" inputMode="decimal" value={v.unitPrice} onChange={(e) => setV({ ...v, unitPrice: e.target.value })} />
          <FieldError errors={errors} name="unitPrice" />
        </Field>
        <Field label="Rabatt %" htmlFor="so-add-disc">
          <Input id="so-add-disc" inputMode="decimal" value={v.discountPercent} onChange={(e) => setV({ ...v, discountPercent: e.target.value })} />
          <FieldError errors={errors} name="discountPercent" />
        </Field>
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" disabled={busy || !product}>{busy ? <Loader2 className="animate-spin" /> : <Plus />} Hinzufügen</Button>
    </form>
  );
}

/** Position bearbeiten oder entfernen (nur Angebot bzw. Auftrag in Erfassung) */
export function SalesItemEditor({ orderId, item }: { orderId: string; item: SalesItemView }) {
  const { busy, errors, error, run } = useSubmit();
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState({ quantity: de(item.quantity), unitPrice: de(item.unitPrice, 4), discountPercent: de(item.discountPercent, 2), note: item.note ?? "" });
  const fid = (k: string) => `soi-${item.id}-${k}`;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" aria-label={`Position ${item.lineNo} ${item.name} bearbeiten`}>Bearbeiten</Button>
      </DialogTrigger>
      <DialogContent title={`${item.articleNumber} ${item.name}`} description={`Preis brutto je ${item.unit}${item.listPrice ? `, Regalpreis ${Number(item.listPrice).toLocaleString("de-DE", { style: "currency", currency: "EUR" })}` : ""}.`}>
        <form
          className="space-y-3 px-5 pb-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(`/api/v1/customer-orders/${orderId}/items/${item.id}`, { method: "PATCH", body: v })) setOpen(false);
          }}
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={`Menge (${item.unit})`} htmlFor={fid("qty")}>
              <Input id={fid("qty")} inputMode="decimal" value={v.quantity} onChange={(e) => setV({ ...v, quantity: e.target.value })} />
              <FieldError errors={errors} name="quantity" />
            </Field>
            <Field label="Preis brutto" htmlFor={fid("price")}>
              <Input id={fid("price")} inputMode="decimal" value={v.unitPrice} onChange={(e) => setV({ ...v, unitPrice: e.target.value })} />
              <FieldError errors={errors} name="unitPrice" />
            </Field>
            <Field label="Rabatt %" htmlFor={fid("disc")}>
              <Input id={fid("disc")} inputMode="decimal" value={v.discountPercent} onChange={(e) => setV({ ...v, discountPercent: e.target.value })} />
              <FieldError errors={errors} name="discountPercent" />
            </Field>
          </div>
          <Field label="Notiz zur Position (steht auf den Belegen)" htmlFor={fid("note")}>
            <Input id={fid("note")} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} maxLength={300} />
          </Field>
          {error && <Alert variant="danger">{error}</Alert>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Speichern</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={async () => { if (await run(`/api/v1/customer-orders/${orderId}/items/${item.id}`, { method: "DELETE" })) setOpen(false); }}>
              <Trash2 /> Position entfernen
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const ICONS = { confirm: CheckCircle2, reserve: Lock, reopen: RotateCcw, procure: ShoppingCart } as const;

/** Aktion ohne Eingaben: bestätigen, reservieren, zur Bearbeitung öffnen, Fehlware bestellen */
export function SalesActionButton({ url, label, icon, variant = "outline", body = {} }: { url: string; label: string; icon: keyof typeof ICONS; variant?: "outline" | "accent"; body?: unknown }) {
  const { busy, error, run, router } = useSubmit();
  const [info, setInfo] = React.useState<string | null>(null);
  const Icon = ICONS[icon];
  return (
    <span className="inline-flex flex-col gap-1">
      <Button
        variant={variant}
        disabled={busy}
        onClick={() =>
          run<{ warnings?: { message: string }[]; created?: { number: string; supplierName: string }[] }>(url, { body }, (d) => {
            const parts = [...(d.created?.map((c) => `Bestellung ${c.number} bei ${c.supplierName} angelegt.`) ?? []), ...(d.warnings?.map((w) => w.message) ?? [])];
            setInfo(parts.length ? parts.join(" ") : null);
            router.refresh();
          })
        }
      >
        {busy ? <Loader2 className="animate-spin" /> : <Icon />} {label}
      </Button>
      {error && <Alert variant="danger">{error}</Alert>}
      {info && <Alert variant="info">{info}</Alert>}
    </span>
  );
}

/** Ware an den Kunden ausgeben (Teil- oder Komplettausgabe) */
export function HandoverDialog({ orderId, items }: { orderId: string; items: SalesItemView[] }) {
  const { busy, errors, error, run } = useSubmit();
  const open_ = items.filter((i) => Number(i.open) > 0);
  const initial = React.useCallback(() => Object.fromEntries(open_.map((i) => [i.id, Number(i.reserved) > 0 ? de(String(Math.min(Number(i.reserved), Number(i.open)))) : ""])), [open_]);
  const [open, setOpen] = React.useState(false);
  const [qty, setQty] = React.useState<Record<string, string>>(initial);
  const [note, setNote] = React.useState("");
  const [key, setKey] = React.useState(newKey);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setQty(initial());
          setKey(newKey());
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="accent"><PackageCheck /> Ware ausgeben</Button>
      </DialogTrigger>
      <DialogContent title="Ware an den Kunden ausgeben" description="Vorbelegt ist die reservierte Menge. Ausgegebene Ware wird als Verkauf aus dem Bestand gebucht." className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <form
          className="space-y-3 px-5 pb-5"
          onSubmit={async (e) => {
            e.preventDefault();
            const lines = Object.entries(qty).filter(([, q]) => q.trim() && Number(q.replace(",", ".")) > 0).map(([itemId, quantity]) => ({ itemId, quantity }));
            if (await run(`/api/v1/customer-orders/${orderId}/handover`, { body: { idempotencyKey: key, lines, note } })) setOpen(false);
          }}
        >
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1">Artikel</th><th className="py-1 text-right">Offen</th><th className="py-1 text-right">Reserviert</th><th className="w-28 py-1 text-right">Ausgeben</th></tr></thead>
            <tbody>
              {open_.map((i) => (
                <tr key={i.id} className="border-t">
                  <td className="py-1.5"><span className="font-mono text-xs">{i.articleNumber}</span> {i.name}{i.reservations.length > 0 && <div className="text-xs text-muted-foreground">Platz {i.reservations.map((r) => r.locationCode).join(", ")}</div>}</td>
                  <td className="py-1.5 text-right tabular-nums">{de(i.open)} {i.unit}</td>
                  <td className="py-1.5 text-right tabular-nums">{de(i.reserved)}</td>
                  <td className="py-1.5 text-right">
                    <Input aria-label={`Menge ${i.name} ausgeben`} inputMode="decimal" className="h-8 text-right" value={qty[i.id] ?? ""} onChange={(e) => setQty({ ...qty, [i.id]: e.target.value })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <FieldError errors={errors} name="lines" />
          <Field label="Notiz (optional)" htmlFor={`ho-note-${orderId}`}>
            <Input id={`ho-note-${orderId}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="z. B. abgeholt von Herrn Maier" />
          </Field>
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" variant="accent" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Ausgabe buchen</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Stornieren bzw. Rest stornieren */
export function SalesCancelDialog({ orderId, partial, isQuote, hasPurchaseOrders }: { orderId: string; partial: boolean; isQuote: boolean; hasPurchaseOrders: boolean }) {
  const { busy, errors, error, run } = useSubmit();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const title = partial ? "Rest stornieren und abschließen" : isQuote ? "Angebot verwerfen" : "Auftrag stornieren";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline"><X /> {partial ? "Rest stornieren" : isQuote ? "Verwerfen" : "Stornieren"}</Button>
      </DialogTrigger>
      <DialogContent title={title} description={`Reservierte Ware wird wieder frei.${hasPurchaseOrders ? " Bestellungen beim Lieferanten bleiben bestehen: bitte im Einkauf prüfen, ob sie storniert werden sollen." : ""}`}>
        <form
          className="space-y-3 px-5 pb-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(`/api/v1/customer-orders/${orderId}/cancel`, { body: { reason } })) setOpen(false);
          }}
        >
          <Field label="Grund" htmlFor={`cancel-so-${orderId}`}>
            <Input id={`cancel-so-${orderId}`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} autoFocus />
            <FieldError errors={errors} name="reason" />
          </Field>
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" variant="danger" disabled={busy}>{busy && <Loader2 className="animate-spin" />} {title}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function SalesPdfLink({ orderId, type }: { orderId: string; type: DocumentType }) {
  return (
    <Button variant="outline" asChild>
      <Link href={`/api/v1/customer-orders/${orderId}/pdf?type=${type}`} target="_blank" prefetch={false}><FileText /> {DOCUMENT_TYPES[type]}</Link>
    </Button>
  );
}
