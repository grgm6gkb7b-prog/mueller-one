"use client";
import { Check, FileText, Loader2, Pencil, Plus, RotateCcw, Send, ShieldCheck, Trash2, Truck, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Field, FieldError, ProductSelect, type Option, type PickedProduct } from "@/components/inventory/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";
import type { OrderItemView } from "@/modules/purchasing/orders";

type Errors = Record<string, string[]>;

/** Gemeinsame Logik für Formulare: Absenden, Fehler, Aktualisieren */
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

/** Neuen Bestellentwurf anlegen */
export function OrderCreateForm({ suppliers, locations, defaultLocationId }: { suppliers: Option[]; locations: Option[]; defaultLocationId: string | null }) {
  const { busy, errors, error, run, router } = useSubmit();
  const [v, setV] = React.useState({ supplierId: "", deliveryLocationId: defaultLocationId ?? locations[0]?.id ?? "", expectedDeliveryDate: "", note: "" });
  return (
    <form
      aria-label="Bestellung anlegen"
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        run<{ id: string }>("/api/v1/purchase-orders", { body: v }, (d) => router.push(`/purchasing/${d.id}`));
      }}
    >
      <Field label="Lieferant" htmlFor="po-supplier">
        <NativeSelect id="po-supplier" value={v.supplierId} onChange={(e) => setV({ ...v, supplierId: e.target.value })}>
          <option value="">Bitte wählen</option>
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </NativeSelect>
        <FieldError errors={errors} name="supplierId" />
      </Field>
      <Field label="Lieferort" htmlFor="po-loc" hint="Vorschlag für den Ziellagerplatz beim Wareneingang">
        <NativeSelect id="po-loc" value={v.deliveryLocationId} onChange={(e) => setV({ ...v, deliveryLocationId: e.target.value })}>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </NativeSelect>
        <FieldError errors={errors} name="deliveryLocationId" />
      </Field>
      <Field label="Gewünschter Liefertermin (optional)" htmlFor="po-date">
        <Input id="po-date" type="date" value={v.expectedDeliveryDate} onChange={(e) => setV({ ...v, expectedDeliveryDate: e.target.value })} />
        <FieldError errors={errors} name="expectedDeliveryDate" />
      </Field>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" variant="accent" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Plus />} Bestellung anlegen</Button>
    </form>
  );
}

/** Kopfdaten eines Entwurfs bearbeiten */
export function OrderHeaderForm({ orderId, version, initial, locations }: { orderId: string; version: number; initial: { deliveryLocationId: string; expectedDeliveryDate: string | null; note: string | null }; locations: Option[] }) {
  const { busy, errors, error, run } = useSubmit();
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState({ deliveryLocationId: initial.deliveryLocationId, expectedDeliveryDate: initial.expectedDeliveryDate ?? "", note: initial.note ?? "" });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline"><Pencil /> Kopfdaten</Button>
      </DialogTrigger>
      <DialogContent title="Kopfdaten der Bestellung" description="Lieferort, Liefertermin und Hinweis an den Lieferanten.">
        <form
          className="space-y-3 px-5 pb-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(`/api/v1/purchase-orders/${orderId}`, { method: "PATCH", body: { ...v, version } })) setOpen(false);
          }}
        >
          <Field label="Lieferort" htmlFor="poh-loc">
            <NativeSelect id="poh-loc" value={v.deliveryLocationId} onChange={(e) => setV({ ...v, deliveryLocationId: e.target.value })}>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Gewünschter Liefertermin" htmlFor="poh-date">
            <Input id="poh-date" type="date" value={v.expectedDeliveryDate} onChange={(e) => setV({ ...v, expectedDeliveryDate: e.target.value })} />
            <FieldError errors={errors} name="expectedDeliveryDate" />
          </Field>
          <Field label="Hinweis an den Lieferanten (steht auf dem Bestellschein)" htmlFor="poh-note">
            <Textarea id="poh-note" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} maxLength={1000} rows={3} />
          </Field>
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Speichern</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Position hinzufügen: Artikel suchen oder scannen, Menge in Einkaufseinheit, Preis aus den Konditionen */
export function AddItemForm({ orderId }: { orderId: string }) {
  const { busy, errors, error, run } = useSubmit();
  const [product, setProduct] = React.useState<PickedProduct | null>(null);
  const [qty, setQty] = React.useState("1");
  const [price, setPrice] = React.useState("");
  return (
    <form
      aria-label="Position hinzufügen"
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!product) return;
        if (await run(`/api/v1/purchase-orders/${orderId}/items`, { body: { productId: product.id, orderQuantity: qty, unitPrice: price } })) {
          setProduct(null);
          setQty("1");
          setPrice("");
        }
      }}
    >
      <Field label="Artikel">
        <ProductSelect value={product} onChange={setProduct} id="po-add-product" />
        <FieldError errors={errors} name="productId" />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Menge (Einkaufseinheit)" htmlFor="po-add-qty" hint="z. B. Paletten, wenn im Artikelstamm hinterlegt">
          <Input id="po-add-qty" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
          <FieldError errors={errors} name="orderQuantity" />
        </Field>
        <Field label="Netto-EK je Basiseinheit (optional)" htmlFor="po-add-price" hint="leer = aus den Lieferantenkonditionen">
          <Input id="po-add-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
          <FieldError errors={errors} name="unitPrice" />
        </Field>
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" disabled={busy || !product}>{busy ? <Loader2 className="animate-spin" /> : <Plus />} Hinzufügen</Button>
    </form>
  );
}

/** Position bearbeiten oder entfernen (nur im Entwurf) */
export function ItemEditor({ orderId, item }: { orderId: string; item: OrderItemView }) {
  const { busy, errors, error, run } = useSubmit();
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState({ orderQuantity: Number(item.orderQuantity).toLocaleString("de-DE", { maximumFractionDigits: 3 }), orderUnitId: item.orderUnitId, unitPrice: Number(item.unitPrice).toLocaleString("de-DE", { maximumFractionDigits: 4, useGrouping: false }), note: item.note ?? "" });
  const fid = (k: string) => `poi-${item.id}-${k}`;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" aria-label={`Position ${item.lineNo} ${item.name} bearbeiten`}>Bearbeiten</Button>
      </DialogTrigger>
      <DialogContent title={`${item.articleNumber} ${item.name}`} description={`Basiseinheit ${item.baseUnit}. Der Preis gilt netto je Basiseinheit.`}>
        <form
          className="space-y-3 px-5 pb-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(`/api/v1/purchase-orders/${orderId}/items/${item.id}`, { method: "PATCH", body: v })) setOpen(false);
          }}
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Menge" htmlFor={fid("qty")}>
              <Input id={fid("qty")} inputMode="decimal" value={v.orderQuantity} onChange={(e) => setV({ ...v, orderQuantity: e.target.value })} />
              <FieldError errors={errors} name="orderQuantity" />
            </Field>
            <Field label="Bestelleinheit" htmlFor={fid("unit")}>
              <NativeSelect id={fid("unit")} value={v.orderUnitId} onChange={(e) => setV({ ...v, orderUnitId: e.target.value })}>
                {item.unitOptions.map((u) => <option key={u.id} value={u.id}>{u.code}{u.factor !== "1" ? ` (= ${Number(u.factor).toLocaleString("de-DE")} ${item.baseUnit})` : ""}</option>)}
              </NativeSelect>
            </Field>
            <Field label={`Netto-EK je ${item.baseUnit}`} htmlFor={fid("price")}>
              <Input id={fid("price")} inputMode="decimal" value={v.unitPrice} onChange={(e) => setV({ ...v, unitPrice: e.target.value })} />
              <FieldError errors={errors} name="unitPrice" />
            </Field>
          </div>
          <Field label="Notiz zur Position" htmlFor={fid("note")}>
            <Input id={fid("note")} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} maxLength={300} />
          </Field>
          {error && <Alert variant="danger">{error}</Alert>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Speichern</Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={async () => {
                if (await run(`/api/v1/purchase-orders/${orderId}/items/${item.id}`, { method: "DELETE" })) setOpen(false);
              }}
            >
              <Trash2 /> Position entfernen
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Einfache Aktion ohne Eingaben (übermitteln, zurückholen, als bestellt markieren) */
export function OrderActionButton({ url, label, icon, variant = "outline" }: { url: string; label: string; icon: "send" | "reopen" | "ordered"; variant?: "outline" | "accent" }) {
  const { busy, error, run } = useSubmit();
  const Icon = icon === "send" ? Send : icon === "reopen" ? RotateCcw : Truck;
  return (
    <span className="inline-flex flex-col gap-1">
      <Button variant={variant} onClick={() => run(url, { body: {} })} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Icon />} {label}</Button>
      {error && <Alert variant="danger">{error}</Alert>}
    </span>
  );
}

/** Freigeben oder ablehnen (Vier-Augen-Prinzip) */
export function DecisionButtons({ orderId }: { orderId: string }) {
  const { busy, errors, error, run } = useSubmit();
  const [open, setOpen] = React.useState(false);
  const [comment, setComment] = React.useState("");
  return (
    <div className="flex flex-wrap items-start gap-2">
      <Button variant="accent" disabled={busy} onClick={() => run(`/api/v1/purchase-orders/${orderId}/decision`, { body: { decision: "APPROVE", comment: null } })}>
        {busy ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Freigeben
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button variant="outline"><X /> Ablehnen</Button>
        </DialogTrigger>
        <DialogContent title="Bestellung ablehnen" description="Die Bestellung geht mit Ihrer Begründung zurück in den Entwurf.">
          <form
            className="space-y-3 px-5 pb-5"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await run(`/api/v1/purchase-orders/${orderId}/decision`, { body: { decision: "REJECT", comment } })) setOpen(false);
            }}
          >
            <Field label="Begründung" htmlFor={`reject-${orderId}`}>
              <Input id={`reject-${orderId}`} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} autoFocus />
              <FieldError errors={errors} name="comment" />
            </Field>
            {error && <Alert variant="danger">{error}</Alert>}
            <Button type="submit" variant="danger" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Ablehnen</Button>
          </form>
        </DialogContent>
      </Dialog>
      {error && !open && <Alert variant="danger">{error}</Alert>}
    </div>
  );
}

/** Auftragsbestätigung erfassen */
export function ConfirmDialog({ orderId, initial }: { orderId: string; initial: { confirmationNumber: string | null; confirmedDeliveryDate: string | null } }) {
  const { busy, errors, error, run } = useSubmit();
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState({ confirmationNumber: initial.confirmationNumber ?? "", confirmedDeliveryDate: initial.confirmedDeliveryDate ?? "" });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline"><Check /> Auftragsbestätigung</Button>
      </DialogTrigger>
      <DialogContent title="Auftragsbestätigung erfassen" description="Der bestätigte Liefertermin ersetzt den gewünschten Termin für Zulauf und Überfälligkeit.">
        <form
          className="space-y-3 px-5 pb-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(`/api/v1/purchase-orders/${orderId}/confirm`, { body: v })) setOpen(false);
          }}
        >
          <Field label="Nummer der Auftragsbestätigung" htmlFor={`ab-${orderId}`}>
            <Input id={`ab-${orderId}`} value={v.confirmationNumber} onChange={(e) => setV({ ...v, confirmationNumber: e.target.value })} maxLength={60} autoFocus />
            <FieldError errors={errors} name="confirmationNumber" />
          </Field>
          <Field label="Bestätigter Liefertermin" htmlFor={`abd-${orderId}`}>
            <Input id={`abd-${orderId}`} type="date" value={v.confirmedDeliveryDate} onChange={(e) => setV({ ...v, confirmedDeliveryDate: e.target.value })} />
            <FieldError errors={errors} name="confirmedDeliveryDate" />
          </Field>
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Speichern</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Stornieren bzw. Rest stornieren */
export function CancelOrderDialog({ orderId, partial }: { orderId: string; partial: boolean }) {
  const { busy, errors, error, run } = useSubmit();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const title = partial ? "Rest stornieren und abschließen" : "Bestellung stornieren";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline"><X /> {partial ? "Rest stornieren" : "Stornieren"}</Button>
      </DialogTrigger>
      <DialogContent title={title} description={partial ? "Die gelieferte Menge bleibt gebucht. Die offene Restmenge zählt nicht mehr als Zulauf." : "Die Bestellung wird nicht mehr ausgeführt. Bitte informieren Sie den Lieferanten, falls sie schon übermittelt wurde."}>
        <form
          className="space-y-3 px-5 pb-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(`/api/v1/purchase-orders/${orderId}/cancel`, { body: { reason } })) setOpen(false);
          }}
        >
          <Field label="Grund" htmlFor={`cancel-po-${orderId}`}>
            <Input id={`cancel-po-${orderId}`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} autoFocus />
            <FieldError errors={errors} name="reason" />
          </Field>
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" variant="danger" disabled={busy}>{busy && <Loader2 className="animate-spin" />} {title}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PdfLink({ orderId }: { orderId: string }) {
  return (
    <Button variant="outline" asChild>
      <Link href={`/api/v1/purchase-orders/${orderId}/pdf`} target="_blank" prefetch={false}><FileText /> Bestellschein (PDF)</Link>
    </Button>
  );
}
