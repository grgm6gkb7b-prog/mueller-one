"use client";
import { CheckCircle2, FileText, Loader2, Pencil, Plus, Receipt, Trash2, Truck, Undo2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Field, FieldError, ProductSelect, type PickedProduct } from "@/components/inventory/shared";
import { CustomerSelect, type PickedCustomer } from "@/components/sales/customer-forms";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Input, NativeSelect } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";
import {
  CUSTOMER_RETURN_REASONS,
  RETURN_CONDITION_LABELS,
  RETURN_CONDITIONS,
  RETURN_REASON_LABELS,
  RETURN_REASONS,
  suggestedBucket,
  SUPPLIER_BUCKET_LABELS,
  SUPPLIER_RETURN_BUCKETS,
  type ReturnReason,
} from "@/modules/returns/labels";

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

// ─── Kundenretouren ──────────────────────────────────────────

/** Neue Kundenretoure ohne Auftragsbezug (Kunde aus dem Stamm oder Laufkundschaft) */
export function CustomerReturnCreateForm({ canPickCustomer }: { canPickCustomer: boolean }) {
  const { busy, errors, error, run, router } = useSubmit();
  const [customer, setCustomer] = React.useState<PickedCustomer | null>(null);
  const [v, setV] = React.useState({ customerName: "", note: "" });
  return (
    <form
      aria-label="Kundenretoure anlegen"
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        run<{ id: string }>("/api/v1/customer-returns", { body: { ...v, customerId: customer?.id ?? null } }, (d) => router.push(`/returns/customer/${d.id}`));
      }}
    >
      {canPickCustomer && (
        <Field label="Kunde aus dem Stamm (optional)" htmlFor="cr-customer">
          <CustomerSelect id="cr-customer" value={customer} onChange={setCustomer} canCreate={false} />
        </Field>
      )}
      {!customer && (
        <Field label="Name (Laufkundschaft, optional)" htmlFor="cr-name">
          <Input id="cr-name" value={v.customerName} onChange={(e) => setV({ ...v, customerName: e.target.value })} maxLength={150} />
        </Field>
      )}
      <Field label="Hinweis (z. B. Kassenbon-Nr.)" htmlFor="cr-note">
        <Input id="cr-note" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} maxLength={1000} />
        <FieldError errors={errors} name="note" />
      </Field>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" variant="accent" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Plus />} Retoure anlegen</Button>
      <p className="text-xs text-muted-foreground">Ware aus einem Kundenauftrag? Dann die Retoure direkt im Auftrag erfassen, damit Menge und Preis geprüft werden.</p>
    </form>
  );
}

/** Retoure zu einem Kundenauftrag anlegen (Auftragsansicht) */
export function CustomerReturnFromOrderButton({ orderId }: { orderId: string }) {
  const { busy, error, run, router } = useSubmit();
  return (
    <span className="inline-flex flex-col gap-1">
      <Button variant="outline" disabled={busy} onClick={() => run<{ id: string }>("/api/v1/customer-returns", { body: { customerOrderId: orderId } }, (d) => router.push(`/returns/customer/${d.id}`))}>
        {busy ? <Loader2 className="animate-spin" /> : <Undo2 />} Retoure erfassen
      </Button>
      {error && <Alert variant="danger">{error}</Alert>}
    </span>
  );
}

type OrderLine = { itemId: string; lineNo: number; articleNumber: string; name: string; unit: string; returnable: string; unitPrice: string };
type Location = { id: string; code: string; storeName?: string };

/** Position zur Kundenretoure hinzufügen */
export function CustomerReturnItemForm({ returnId, orderLines, locations, hasOrder }: { returnId: string; orderLines: OrderLine[]; locations: Location[]; hasOrder: boolean }) {
  const { busy, errors, error, run } = useSubmit();
  const first = orderLines.find((l) => Number(l.returnable) > 0);
  const [product, setProduct] = React.useState<PickedProduct | null>(null);
  const [v, setV] = React.useState({ customerOrderItemId: first?.itemId ?? "", quantity: first ? de(first.returnable) : "1", reason: "NOT_NEEDED", condition: "RESALEABLE", locationId: "", unitPrice: "", note: "" });
  const line = orderLines.find((l) => l.itemId === v.customerOrderItemId);
  return (
    <form
      aria-label="Position zur Retoure hinzufügen"
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const body = hasOrder ? { ...v, productId: null } : { ...v, customerOrderItemId: null, productId: product?.id ?? null };
        if (await run(`/api/v1/customer-returns/${returnId}/items`, { body })) {
          setProduct(null);
          setV({ ...v, unitPrice: "", note: "" });
        }
      }}
    >
      {hasOrder ? (
        <Field label="Auftragsposition" htmlFor="cri-line">
          <NativeSelect id="cri-line" value={v.customerOrderItemId} onChange={(e) => {
            const l = orderLines.find((x) => x.itemId === e.target.value);
            setV({ ...v, customerOrderItemId: e.target.value, quantity: l ? de(l.returnable) : v.quantity });
          }}>
            {orderLines.map((l) => (
              <option key={l.itemId} value={l.itemId} disabled={Number(l.returnable) <= 0}>
                {l.lineNo}. {l.articleNumber} {l.name} (noch {de(l.returnable)} {l.unit})
              </option>
            ))}
          </NativeSelect>
          <FieldError errors={errors} name="customerOrderItemId" />
        </Field>
      ) : (
        <Field label="Artikel" htmlFor="cri-product">
          <ProductSelect id="cri-product" value={product} onChange={setProduct} />
          <FieldError errors={errors} name="productId" />
        </Field>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label={`Menge${line ? ` (${line.unit})` : ""}`} htmlFor="cri-qty">
          <Input id="cri-qty" inputMode="decimal" value={v.quantity} onChange={(e) => setV({ ...v, quantity: e.target.value })} />
          <FieldError errors={errors} name="quantity" />
        </Field>
        <Field label="Erstattung je Einheit" htmlFor="cri-price" hint={line ? `aus Auftrag ${de(line.unitPrice, 2)} €` : "leer = Regalpreis"}>
          <Input id="cri-price" inputMode="decimal" value={v.unitPrice} onChange={(e) => setV({ ...v, unitPrice: e.target.value })} placeholder="automatisch" />
          <FieldError errors={errors} name="unitPrice" />
        </Field>
      </div>
      <Field label="Grund" htmlFor="cri-reason">
        <NativeSelect id="cri-reason" value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })}>
          {CUSTOMER_RETURN_REASONS.map((r) => <option key={r} value={r}>{RETURN_REASON_LABELS[r]}</option>)}
        </NativeSelect>
      </Field>
      <Field label="Zustand der Ware" htmlFor="cri-condition" hint="Bestimmt die Bestandsart: einwandfrei = frei verfügbar, zu prüfen = gesperrt.">
        <NativeSelect id="cri-condition" value={v.condition} onChange={(e) => setV({ ...v, condition: e.target.value })}>
          {RETURN_CONDITIONS.map((c) => <option key={c} value={c}>{RETURN_CONDITION_LABELS[c]}</option>)}
        </NativeSelect>
      </Field>
      <Field label="Lagerplatz" htmlFor="cri-location">
        <NativeSelect id="cri-location" value={v.locationId} onChange={(e) => setV({ ...v, locationId: e.target.value })}>
          <option value="">Standardplatz des Artikels</option>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.code}</option>)}
        </NativeSelect>
        <FieldError errors={errors} name="locationId" />
      </Field>
      <Field label="Notiz (optional)" htmlFor="cri-note">
        <Input id="cri-note" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} maxLength={300} />
      </Field>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" variant="outline" disabled={busy || (hasOrder ? !v.customerOrderItemId : !product)}>{busy ? <Loader2 className="animate-spin" /> : <Plus />} Position hinzufügen</Button>
    </form>
  );
}

// ─── Gemeinsame Aktionen ─────────────────────────────────────

export function RemoveItemButton({ url, label }: { url: string; label: string }) {
  const { busy, error, run } = useSubmit();
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button variant="ghost" size="sm" aria-label={label} disabled={busy} onClick={() => run(url, { method: "DELETE" })}>
        {busy ? <Loader2 className="animate-spin" /> : <Trash2 />}
      </Button>
      {error && <span className="text-xs text-danger">{error}</span>}
    </span>
  );
}

const ICONS = { post: CheckCircle2, ship: Truck } as const;

/** Buchen bzw. Versenden mit Rückfrage */
export function ReturnPostDialog({ url, label, icon, description }: { url: string; label: string; icon: keyof typeof ICONS; description: string }) {
  const { busy, error, run } = useSubmit();
  const [open, setOpen] = React.useState(false);
  const Icon = ICONS[icon];
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="accent"><Icon /> {label}</Button>
      </DialogTrigger>
      <DialogContent title={label} description={description}>
        <div className="space-y-3 px-5 pb-5">
          {error && <Alert variant="danger">{error}</Alert>}
          <Button variant="accent" disabled={busy} onClick={async () => { if (await run(url, { body: {} })) setOpen(false); }}>{busy ? <Loader2 className="animate-spin" /> : <Icon />} Jetzt {icon === "post" ? "buchen" : "versenden"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ReturnCancelDialog({ url }: { url: string }) {
  const { busy, errors, error, run } = useSubmit();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline"><X /> Verwerfen</Button>
      </DialogTrigger>
      <DialogContent title="Entwurf verwerfen" description="Der Beleg bleibt mit Grund erhalten, es wird nichts gebucht.">
        <form className="space-y-3 px-5 pb-5" onSubmit={async (e) => { e.preventDefault(); if (await run(url, { body: { reason } })) setOpen(false); }}>
          <Field label="Grund" htmlFor="ret-cancel-reason">
            <Input id="ret-cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} autoFocus />
            <FieldError errors={errors} name="reason" />
          </Field>
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" variant="danger" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Verwerfen</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ReturnPdfLink({ href, label }: { href: string; label: string }) {
  return (
    <Button variant="outline" asChild>
      <Link href={href} target="_blank" prefetch={false}><FileText /> {label}</Link>
    </Button>
  );
}

// ─── Lieferantenretouren ─────────────────────────────────────

type SupplierOption = { id: string; supplierNumber: string; name: string };
type ReceiptOption = { id: string; number: string; supplierId: string; deliveryNoteNumber: string; postedAt: string | null };

export function SupplierReturnCreateForm({ suppliers, receipts, initialReceiptId }: { suppliers: SupplierOption[]; receipts: ReceiptOption[]; initialReceiptId?: string | null }) {
  const { busy, errors, error, run, router } = useSubmit();
  const initialReceipt = receipts.find((r) => r.id === initialReceiptId);
  const [v, setV] = React.useState({ supplierId: initialReceipt?.supplierId ?? "", goodsReceiptId: initialReceipt?.id ?? "", rmaNumber: "", note: "" });
  const own = receipts.filter((r) => r.supplierId === v.supplierId);
  return (
    <form
      aria-label="Lieferantenretoure anlegen"
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        run<{ id: string }>("/api/v1/supplier-returns", { body: v }, (d) => router.push(`/returns/supplier/${d.id}`));
      }}
    >
      <Field label="Lieferant" htmlFor="sr-supplier">
        <NativeSelect id="sr-supplier" value={v.supplierId} onChange={(e) => setV({ ...v, supplierId: e.target.value, goodsReceiptId: "" })}>
          <option value="">Bitte wählen</option>
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.supplierNumber} {s.name}</option>)}
        </NativeSelect>
        <FieldError errors={errors} name="supplierId" />
      </Field>
      <Field label="Aus Wareneingang (optional)" htmlFor="sr-receipt" hint="Mit Wareneingang werden Mengen und Preise aus der Lieferung geprüft.">
        <NativeSelect id="sr-receipt" value={v.goodsReceiptId} onChange={(e) => setV({ ...v, goodsReceiptId: e.target.value })} disabled={!v.supplierId}>
          <option value="">ohne Wareneingang</option>
          {own.map((r) => <option key={r.id} value={r.id}>{r.number} · LS {r.deliveryNoteNumber}{r.postedAt ? ` · ${new Date(r.postedAt).toLocaleDateString("de-DE")}` : ""}</option>)}
        </NativeSelect>
        <FieldError errors={errors} name="goodsReceiptId" />
      </Field>
      <Field label="Rücksendenummer (RMA, optional)" htmlFor="sr-rma">
        <Input id="sr-rma" value={v.rmaNumber} onChange={(e) => setV({ ...v, rmaNumber: e.target.value })} maxLength={60} />
      </Field>
      <Field label="Hinweis (optional)" htmlFor="sr-note">
        <Input id="sr-note" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} maxLength={1000} />
      </Field>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" variant="accent" disabled={busy || !v.supplierId}>{busy ? <Loader2 className="animate-spin" /> : <Plus />} Rücksendung anlegen</Button>
    </form>
  );
}

type ReceiptLine = { itemId: string; articleNumber: string; name: string; unit: string; locationCode: string; returnable: string; damaged: string };

export function SupplierReturnItemForm({ returnId, receiptLines, locations, hasReceipt }: { returnId: string; receiptLines: ReceiptLine[]; locations: Location[]; hasReceipt: boolean }) {
  const { busy, errors, error, run } = useSubmit();
  const first = receiptLines.find((l) => Number(l.returnable) > 0);
  const [product, setProduct] = React.useState<PickedProduct | null>(null);
  const [v, setV] = React.useState({ goodsReceiptItemId: first?.itemId ?? "", quantity: first ? de(Number(first.damaged) > 0 ? first.damaged : first.returnable) : "1", reason: first && Number(first.damaged) > 0 ? "DAMAGED" : "DEFECT", bucket: "", locationId: "", unitPrice: "", note: "" });
  const line = receiptLines.find((l) => l.itemId === v.goodsReceiptItemId);
  return (
    <form
      aria-label="Position zur Rücksendung hinzufügen"
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const body = hasReceipt ? { ...v, productId: null } : { ...v, goodsReceiptItemId: null, productId: product?.id ?? null };
        if (await run(`/api/v1/supplier-returns/${returnId}/items`, { body })) {
          setProduct(null);
          setV({ ...v, unitPrice: "", note: "" });
        }
      }}
    >
      {hasReceipt ? (
        <Field label="Gelieferte Position" htmlFor="sri-line">
          <NativeSelect id="sri-line" value={v.goodsReceiptItemId} onChange={(e) => {
            const l = receiptLines.find((x) => x.itemId === e.target.value);
            setV({ ...v, goodsReceiptItemId: e.target.value, quantity: l ? de(l.returnable) : v.quantity });
          }}>
            {receiptLines.map((l) => (
              <option key={l.itemId} value={l.itemId} disabled={Number(l.returnable) <= 0}>
                {l.articleNumber} {l.name} (noch {de(l.returnable)} {l.unit}{Number(l.damaged) > 0 ? `, ${de(l.damaged)} beschädigt geliefert` : ""})
              </option>
            ))}
          </NativeSelect>
          <FieldError errors={errors} name="goodsReceiptItemId" />
        </Field>
      ) : (
        <Field label="Artikel" htmlFor="sri-product">
          <ProductSelect id="sri-product" value={product} onChange={setProduct} />
          <FieldError errors={errors} name="productId" />
        </Field>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label={`Menge${line ? ` (${line.unit})` : ""}`} htmlFor="sri-qty">
          <Input id="sri-qty" inputMode="decimal" value={v.quantity} onChange={(e) => setV({ ...v, quantity: e.target.value })} />
          <FieldError errors={errors} name="quantity" />
        </Field>
        <Field label="Gutschrift je Einheit (netto)" htmlFor="sri-price" hint="leer = Einkaufspreis">
          <Input id="sri-price" inputMode="decimal" value={v.unitPrice} onChange={(e) => setV({ ...v, unitPrice: e.target.value })} placeholder="automatisch" />
          <FieldError errors={errors} name="unitPrice" />
        </Field>
      </div>
      <Field label="Grund" htmlFor="sri-reason">
        <NativeSelect id="sri-reason" value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })}>
          {RETURN_REASONS.map((r) => <option key={r} value={r}>{RETURN_REASON_LABELS[r]}</option>)}
        </NativeSelect>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Aus Bestandsart" htmlFor="sri-bucket">
          <NativeSelect id="sri-bucket" value={v.bucket} onChange={(e) => setV({ ...v, bucket: e.target.value })}>
            <option value="">nach Grund ({SUPPLIER_BUCKET_LABELS[suggestedBucket(v.reason as ReturnReason)]})</option>
            {SUPPLIER_RETURN_BUCKETS.map((b) => <option key={b} value={b}>{SUPPLIER_BUCKET_LABELS[b]}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Von Lagerplatz" htmlFor="sri-location">
          <NativeSelect id="sri-location" value={v.locationId} onChange={(e) => setV({ ...v, locationId: e.target.value })}>
            <option value="">{line ? `wie Wareneingang (${line.locationCode})` : "Platz mit Bestand"}</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.code}{l.storeName ? ` · ${l.storeName}` : ""}</option>)}
          </NativeSelect>
          <FieldError errors={errors} name="locationId" />
        </Field>
      </div>
      <Field label="Notiz (optional)" htmlFor="sri-note">
        <Input id="sri-note" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} maxLength={300} />
      </Field>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" variant="outline" disabled={busy || (hasReceipt ? !v.goodsReceiptItemId : !product)}>{busy ? <Loader2 className="animate-spin" /> : <Plus />} Position hinzufügen</Button>
    </form>
  );
}

export function SupplierCreditDialog({ returnId, expected }: { returnId: string; expected: string }) {
  const { busy, errors, error, run } = useSubmit();
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState({ creditNoteNumber: "", creditedAmount: de(expected, 2) });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="accent"><Receipt /> Gutschrift erfassen</Button>
      </DialogTrigger>
      <DialogContent title="Gutschrift des Lieferanten" description={`Erwartet: ${Number(expected).toLocaleString("de-DE", { style: "currency", currency: "EUR" })} netto. Abweichungen werden festgehalten.`}>
        <form className="space-y-3 px-5 pb-5" onSubmit={async (e) => { e.preventDefault(); if (await run(`/api/v1/supplier-returns/${returnId}/credit`, { body: v })) setOpen(false); }}>
          <Field label="Gutschriftsnummer" htmlFor="sc-number">
            <Input id="sc-number" value={v.creditNoteNumber} onChange={(e) => setV({ ...v, creditNoteNumber: e.target.value })} maxLength={60} autoFocus />
            <FieldError errors={errors} name="creditNoteNumber" />
          </Field>
          <Field label="Betrag netto (€)" htmlFor="sc-amount">
            <Input id="sc-amount" inputMode="decimal" value={v.creditedAmount} onChange={(e) => setV({ ...v, creditedAmount: e.target.value })} />
            <FieldError errors={errors} name="creditedAmount" />
          </Field>
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" variant="accent" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Gutschrift speichern</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function SupplierReturnHeaderForm({ returnId, version, rmaNumber, note }: { returnId: string; version: number; rmaNumber: string | null; note: string | null }) {
  const { busy, errors, error, run } = useSubmit();
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState({ rmaNumber: rmaNumber ?? "", note: note ?? "" });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline"><Pencil /> RMA und Hinweis</Button>
      </DialogTrigger>
      <DialogContent title="RMA und Hinweis" description="Die Rücksendenummer des Lieferanten kann auch nach dem Versand nachgetragen werden.">
        <form className="space-y-3 px-5 pb-5" onSubmit={async (e) => { e.preventDefault(); if (await run(`/api/v1/supplier-returns/${returnId}`, { method: "PATCH", body: { ...v, version } })) setOpen(false); }}>
          <Field label="Rücksendenummer (RMA)" htmlFor="srh-rma">
            <Input id="srh-rma" value={v.rmaNumber} onChange={(e) => setV({ ...v, rmaNumber: e.target.value })} maxLength={60} />
            <FieldError errors={errors} name="rmaNumber" />
          </Field>
          <Field label="Hinweis" htmlFor="srh-note">
            <Input id="srh-note" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} maxLength={1000} />
          </Field>
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" variant="accent" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Speichern</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
