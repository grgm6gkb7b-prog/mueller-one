"use client";
import { CheckCheck, Loader2, MessageSquareWarning, Pencil, Plus, RotateCcw, ShieldCheck, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Field, FieldError, ProductSelect, type Option, type PickedProduct } from "@/components/inventory/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";

type Errors = Record<string, string[]>;
const de = (v: string | null, digits = 2) => (v === null ? "" : Number(v).toLocaleString("de-DE", { maximumFractionDigits: digits, useGrouping: false }));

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

type HeaderValues = { supplierInvoiceNumber: string; invoiceDate: string; dueDate: string; printedGrossTotal: string; surchargeNet: string; note: string };

function HeaderFields({ v, setV, errors, prefix }: { v: HeaderValues; setV: (v: HeaderValues) => void; errors: Errors; prefix: string }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Rechnungsnummer des Lieferanten" htmlFor={`${prefix}-nr`}>
          <Input id={`${prefix}-nr`} value={v.supplierInvoiceNumber} onChange={(e) => setV({ ...v, supplierInvoiceNumber: e.target.value })} maxLength={60} />
          <FieldError errors={errors} name="supplierInvoiceNumber" />
        </Field>
        <Field label="Rechnungsbetrag brutto laut Beleg (€)" htmlFor={`${prefix}-gross`} hint="Wird beim Abschließen mit den Positionen abgeglichen.">
          <Input id={`${prefix}-gross`} inputMode="decimal" value={v.printedGrossTotal} onChange={(e) => setV({ ...v, printedGrossTotal: e.target.value })} />
          <FieldError errors={errors} name="printedGrossTotal" />
        </Field>
        <Field label="Rechnungsdatum" htmlFor={`${prefix}-date`}>
          <Input id={`${prefix}-date`} type="date" value={v.invoiceDate} onChange={(e) => setV({ ...v, invoiceDate: e.target.value })} />
          <FieldError errors={errors} name="invoiceDate" />
        </Field>
        <Field label="Fällig am (optional)" htmlFor={`${prefix}-due`}>
          <Input id={`${prefix}-due`} type="date" value={v.dueDate} onChange={(e) => setV({ ...v, dueDate: e.target.value })} />
          <FieldError errors={errors} name="dueDate" />
        </Field>
        <Field label="Fracht und Zuschläge netto (€, optional)" htmlFor={`${prefix}-sur`} hint="Regelsteuersatz 19 %">
          <Input id={`${prefix}-sur`} inputMode="decimal" value={v.surchargeNet} onChange={(e) => setV({ ...v, surchargeNet: e.target.value })} />
          <FieldError errors={errors} name="surchargeNet" />
        </Field>
      </div>
      <Field label="Notiz (optional)" htmlFor={`${prefix}-note`}>
        <Textarea id={`${prefix}-note`} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} maxLength={1000} rows={2} />
      </Field>
    </>
  );
}

/** Rechnung zu einer Bestellung erfassen */
export function InvoiceCreateDialog({ orders, defaultOrderId, today }: { orders: Option[]; defaultOrderId: string | null; today: string }) {
  const { busy, errors, error, run, router } = useSubmit();
  const [open, setOpen] = React.useState(Boolean(defaultOrderId));
  const [orderId, setOrderId] = React.useState(defaultOrderId ?? "");
  const [v, setV] = React.useState<HeaderValues>({ supplierInvoiceNumber: "", invoiceDate: today, dueDate: "", printedGrossTotal: "", surchargeNet: "", note: "" });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="accent"><Plus /> Rechnung erfassen</Button>
      </DialogTrigger>
      <DialogContent title="Rechnung erfassen" description="Die Positionen werden mit der gelieferten, noch nicht berechneten Menge zum Bestellpreis vorbelegt. Danach an den Beleg anpassen.">
        <form
          aria-label="Rechnung erfassen"
          className="space-y-3 px-5 pb-5"
          onSubmit={(e) => {
            e.preventDefault();
            run<{ id: string }>("/api/v1/supplier-invoices", { body: { purchaseOrderId: orderId, ...v } }, (d) => router.push(`/purchasing/invoices/${d.id}`));
          }}
        >
          <Field label="Bestellung" htmlFor="inv-order">
            <NativeSelect id="inv-order" value={orderId} onChange={(e) => setOrderId(e.target.value)}>
              <option value="">Bitte wählen</option>
              {orders.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </NativeSelect>
            <FieldError errors={errors} name="purchaseOrderId" />
          </Field>
          <HeaderFields v={v} setV={setV} errors={errors} prefix="inv-new" />
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" variant="accent" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Plus />} Anlegen</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Kopfdaten in Erfassung ändern */
export function InvoiceHeaderDialog({ invoiceId, version, initial }: { invoiceId: string; version: number; initial: { supplierInvoiceNumber: string; invoiceDate: string; dueDate: string | null; printedGrossTotal: string | null; surchargeNet: string; note: string | null } }) {
  const { busy, errors, error, run } = useSubmit();
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState<HeaderValues>({
    supplierInvoiceNumber: initial.supplierInvoiceNumber,
    invoiceDate: initial.invoiceDate,
    dueDate: initial.dueDate ?? "",
    printedGrossTotal: de(initial.printedGrossTotal),
    surchargeNet: Number(initial.surchargeNet) ? de(initial.surchargeNet) : "",
    note: initial.note ?? "",
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline"><Pencil /> Kopfdaten und Betrag</Button>
      </DialogTrigger>
      <DialogContent title="Kopfdaten der Rechnung" description="Angaben wie auf dem Beleg des Lieferanten.">
        <form
          className="space-y-3 px-5 pb-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(`/api/v1/supplier-invoices/${invoiceId}`, { method: "PATCH", body: { ...v, version } })) setOpen(false);
          }}
        >
          <HeaderFields v={v} setV={setV} errors={errors} prefix={`inv-${invoiceId}`} />
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Speichern</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Menge und Preis einer Rechnungsposition */
export function InvoiceLineEditor({ invoiceId, line }: { invoiceId: string; line: { id: string; lineNo: number; articleNumber: string; name: string; baseUnit: string; quantity: string; unitPrice: string; note: string | null } }) {
  const { busy, errors, error, run } = useSubmit();
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState({ quantity: de(line.quantity, 3), unitPrice: de(line.unitPrice, 4), note: line.note ?? "" });
  const fid = (k: string) => `invl-${line.id}-${k}`;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" aria-label={`Rechnungsposition ${line.lineNo} ${line.name} bearbeiten`}>Bearbeiten</Button>
      </DialogTrigger>
      <DialogContent title={`${line.articleNumber} ${line.name}`} description={`Menge und Netto-Preis je ${line.baseUnit} wie auf der Rechnung.`}>
        <form
          className="space-y-3 px-5 pb-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(`/api/v1/supplier-invoices/${invoiceId}/items/${line.id}`, { method: "PATCH", body: v })) setOpen(false);
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={`Berechnete Menge (${line.baseUnit})`} htmlFor={fid("qty")}>
              <Input id={fid("qty")} inputMode="decimal" value={v.quantity} onChange={(e) => setV({ ...v, quantity: e.target.value })} />
              <FieldError errors={errors} name="quantity" />
            </Field>
            <Field label={`Netto-Preis je ${line.baseUnit}`} htmlFor={fid("price")}>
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
                if (await run(`/api/v1/supplier-invoices/${invoiceId}/items/${line.id}`, { method: "DELETE" })) setOpen(false);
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

/** Position hinzufügen (z. B. nicht bestellter Artikel oder zuvor entfernte Position) */
export function AddInvoiceLineForm({ invoiceId }: { invoiceId: string }) {
  const { busy, errors, error, run } = useSubmit();
  const [product, setProduct] = React.useState<PickedProduct | null>(null);
  const [qty, setQty] = React.useState("1");
  const [price, setPrice] = React.useState("");
  return (
    <form
      aria-label="Rechnungsposition hinzufügen"
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!product) return;
        if (await run(`/api/v1/supplier-invoices/${invoiceId}/items`, { body: { productId: product.id, quantity: qty, unitPrice: price } })) {
          setProduct(null);
          setQty("1");
          setPrice("");
        }
      }}
    >
      <Field label="Artikel">
        <ProductSelect value={product} onChange={setProduct} id="inv-add-product" />
        <FieldError errors={errors} name="productId" />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Menge (Basiseinheit)" htmlFor="inv-add-qty">
          <Input id="inv-add-qty" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
          <FieldError errors={errors} name="quantity" />
        </Field>
        <Field label="Netto-Preis je Basiseinheit" htmlFor="inv-add-price">
          <Input id="inv-add-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
          <FieldError errors={errors} name="unitPrice" />
        </Field>
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" disabled={busy || !product}>{busy ? <Loader2 className="animate-spin" /> : <Plus />} Hinzufügen</Button>
    </form>
  );
}

/** Abschließen bzw. wieder bearbeiten */
export function InvoiceActionButton({ url, label, icon, variant = "outline" }: { url: string; label: string; icon: "submit" | "reopen"; variant?: "outline" | "accent" }) {
  const { busy, error, run } = useSubmit();
  const Icon = icon === "submit" ? CheckCheck : RotateCcw;
  return (
    <span className="inline-flex max-w-xl flex-col gap-1">
      <Button variant={variant} onClick={() => run(url, { body: {} })} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Icon />} {label}</Button>
      {error && <Alert variant="danger">{error}</Alert>}
    </span>
  );
}

/** Abweichung freigeben oder beanstanden (zweite Person, Begründung Pflicht) */
export function InvoiceDecisionButtons({ invoiceId }: { invoiceId: string }) {
  const { busy, errors, error, run } = useSubmit();
  const [mode, setMode] = React.useState<"APPROVE" | "DISPUTE" | null>(null);
  const [comment, setComment] = React.useState("");
  const title = mode === "APPROVE" ? "Abweichung freigeben" : "Rechnung beanstanden";
  return (
    <Dialog open={mode !== null} onOpenChange={(o) => !o && setMode(null)}>
      <div className="flex flex-wrap gap-2">
        <Button variant="accent" onClick={() => setMode("APPROVE")}><ShieldCheck /> Abweichung freigeben</Button>
        <Button variant="outline" onClick={() => setMode("DISPUTE")}><MessageSquareWarning /> Beanstanden</Button>
      </div>
      <DialogContent title={title} description={mode === "APPROVE" ? "Die Rechnung wird trotz Abweichung zur Zahlung freigegeben. Die Begründung steht im Verlauf." : "Die Rechnung wird nicht bezahlt. Der Einkauf bittet den Lieferanten um Korrektur oder Gutschrift."}>
        <form
          className="space-y-3 px-5 pb-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(`/api/v1/supplier-invoices/${invoiceId}/decision`, { body: { decision: mode, comment } })) setMode(null);
          }}
        >
          <Field label="Begründung" htmlFor={`inv-decision-${invoiceId}`}>
            <Input id={`inv-decision-${invoiceId}`} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} autoFocus />
            <FieldError errors={errors} name="comment" />
          </Field>
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" variant={mode === "APPROVE" ? "accent" : "danger"} disabled={busy}>{busy && <Loader2 className="animate-spin" />} {title}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CancelInvoiceDialog({ invoiceId }: { invoiceId: string }) {
  const { busy, errors, error, run } = useSubmit();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline"><X /> Stornieren</Button>
      </DialogTrigger>
      <DialogContent title="Rechnung stornieren" description="Zum Beispiel bei Doppelerfassung oder wenn der Lieferant die Rechnung durch eine neue ersetzt. Die Rechnungsnummer wird wieder frei.">
        <form
          className="space-y-3 px-5 pb-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(`/api/v1/supplier-invoices/${invoiceId}/cancel`, { body: { reason } })) setOpen(false);
          }}
        >
          <Field label="Grund" htmlFor={`cancel-inv-${invoiceId}`}>
            <Input id={`cancel-inv-${invoiceId}`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} autoFocus />
            <FieldError errors={errors} name="reason" />
          </Field>
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" variant="danger" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Stornieren</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
