"use client";
import { Check, Loader2, PackageCheck, Printer, ScanLine, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Field, FieldError, type Option } from "@/components/inventory/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Checkbox, Input, NativeSelect } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";
import type { ReceiptItemView } from "@/modules/receiving/service";

export type ReceivableOrder = { id: string; label: string; supplierId: string; deliveryLocationId: string };

/** Neuen Wareneingang zu einem Lieferschein anlegen – mit Bestellbezug übernimmt er Positionen und Sollmengen */
export function ReceiptCreateForm({ suppliers, locations, orders = [], preselectOrderId }: { suppliers: Option[]; locations: Option[]; orders?: ReceivableOrder[]; preselectOrderId?: string }) {
  const router = useRouter();
  const pre = orders.find((o) => o.id === preselectOrderId);
  const [values, setValues] = React.useState({ supplierId: pre?.supplierId ?? "", purchaseOrderId: pre?.id ?? "", deliveryNoteNumber: "", deliveryNoteDate: "", purchaseOrderReference: "", locationId: pre?.deliveryLocationId ?? locations[0]?.id ?? "", note: "" });
  const supplierOrders = orders.filter((o) => o.supplierId === values.supplierId);
  const [busy, setBusy] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const set = (k: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setValues((v) => ({ ...v, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setError(null);
    const r = await apiCall<{ id: string }>("/api/v1/goods-receipts", { body: values });
    setBusy(false);
    if (!r.ok) {
      setErrors(r.fieldErrors);
      return setError(r.message);
    }
    router.push(`/goods-receipts/${r.data.id}`);
  }

  return (
    <form onSubmit={submit} className="space-y-3" aria-label="Wareneingang anlegen">
      <Field label="Lieferant" htmlFor="gr-supplier">
        <NativeSelect id="gr-supplier" value={values.supplierId} onChange={(e) => setValues((v) => ({ ...v, supplierId: e.target.value, purchaseOrderId: "" }))}>
          <option value="">Bitte wählen</option>
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </NativeSelect>
        <FieldError errors={errors} name="supplierId" />
      </Field>
      {supplierOrders.length > 0 && (
        <Field label="Bestellung" htmlFor="gr-order" hint="Mit Bestellbezug werden die offenen Bestellpositionen als Sollmengen übernommen und die Lieferung in der Bestellung verbucht.">
          <NativeSelect
            id="gr-order"
            value={values.purchaseOrderId}
            onChange={(e) => {
              const o = supplierOrders.find((x) => x.id === e.target.value);
              setValues((v) => ({ ...v, purchaseOrderId: e.target.value, locationId: o?.deliveryLocationId ?? v.locationId }));
            }}
          >
            <option value="">ohne Bestellbezug</option>
            {supplierOrders.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </NativeSelect>
          <FieldError errors={errors} name="purchaseOrderId" />
        </Field>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Lieferscheinnummer" htmlFor="gr-dn">
          <Input id="gr-dn" value={values.deliveryNoteNumber} onChange={set("deliveryNoteNumber")} maxLength={60} />
          <FieldError errors={errors} name="deliveryNoteNumber" />
        </Field>
        <Field label="Lieferscheindatum" htmlFor="gr-dnd">
          <Input id="gr-dnd" type="date" value={values.deliveryNoteDate} onChange={set("deliveryNoteDate")} />
          <FieldError errors={errors} name="deliveryNoteDate" />
        </Field>
      </div>
      {!values.purchaseOrderId && (
        <Field label="Fremde Bestellnummer (optional)" htmlFor="gr-po" hint="Freitext, z. B. Bestellnummer des Lieferanten, wenn keine Bestellung in MÜLLER ONE vorliegt.">
          <Input id="gr-po" value={values.purchaseOrderReference} onChange={set("purchaseOrderReference")} maxLength={60} />
        </Field>
      )}
      <Field label="Ziellagerplatz" htmlFor="gr-loc" hint="Artikel mit eigenem Standardlagerplatz werden dort eingebucht.">
        <NativeSelect id="gr-loc" value={values.locationId} onChange={set("locationId")}>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </NativeSelect>
        <FieldError errors={errors} name="locationId" />
      </Field>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" variant="accent" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Wareneingang anlegen</Button>
    </form>
  );
}

type ScanFeedback = { ok: boolean; text: string };

/** Scan-Arbeitsplatz: Scanner tippt den Code und schließt mit Enter ab, jeder Scan zählt die Menge hoch. */
export function ScanPanel({ receiptId }: { receiptId: string }) {
  const router = useRouter();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [code, setCode] = React.useState("");
  const [quantity, setQuantity] = React.useState("1");
  const [damaged, setDamaged] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [feedback, setFeedback] = React.useState<ScanFeedback | null>(null);

  async function scan(e: React.FormEvent) {
    e.preventDefault();
    if (!code.trim()) return;
    setBusy(true);
    const r = await apiCall<{ message: string }>(`/api/v1/goods-receipts/${receiptId}/scan`, { body: { code, quantity, damaged } });
    setBusy(false);
    if (!r.ok) setFeedback({ ok: false, text: r.fieldErrors.quantity?.join(" ") ?? r.message });
    else {
      setFeedback({ ok: true, text: r.data.message });
      setCode("");
      setQuantity("1");
      setDamaged(false);
      router.refresh();
    }
    inputRef.current?.focus();
  }

  return (
    <form onSubmit={scan} className="space-y-3" aria-label="Artikel scannen">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_7rem]">
        <Field label="Barcode oder Artikelnummer" htmlFor="scan-code">
          <Input id="scan-code" ref={inputRef} value={code} onChange={(e) => setCode(e.target.value)} autoFocus autoComplete="off" placeholder="Scannen oder eintippen, dann Enter" />
        </Field>
        <Field label="Menge" htmlFor="scan-qty">
          <Input id="scan-qty" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={damaged} onChange={(e) => setDamaged(e.target.checked)} /> Beschädigt (geht in den Bestand „beschädigt“)
      </label>
      <Button type="submit" disabled={busy || !code.trim()}>{busy ? <Loader2 className="animate-spin" /> : <ScanLine />} Erfassen</Button>
      {feedback && <Alert variant={feedback.ok ? "success" : "danger"}>{feedback.text}</Alert>}
    </form>
  );
}

/** Position bearbeiten: Sollmenge laut Lieferschein, Ist, beschädigt, Lagerplatz, zurückweisen */
export function ItemEditor({ receiptId, item, locations }: { receiptId: string; item: ReceiptItemView; locations: Option[] }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState({ expectedQuantity: item.expectedQuantity ?? "", receivedQuantity: item.receivedQuantity, damagedQuantity: item.damagedQuantity, locationId: item.locationId, rejected: item.rejected, note: item.note ?? "" });
  const [busy, setBusy] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const fid = (k: string) => `it-${item.id}-${k}`;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setError(null);
    const r = await apiCall(`/api/v1/goods-receipts/${receiptId}/items/${item.id}`, { method: "PATCH", body: v });
    setBusy(false);
    if (!r.ok) {
      setErrors(r.fieldErrors);
      return setError(r.message);
    }
    setOpen(false);
    router.refresh();
  }
  async function remove() {
    setBusy(true);
    const r = await apiCall(`/api/v1/goods-receipts/${receiptId}/items/${item.id}`, { method: "DELETE" });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setOpen(false);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" aria-label={`${item.name} bearbeiten`}>Bearbeiten</Button>
      </DialogTrigger>
      <DialogContent title={`${item.articleNumber} ${item.name}`} description={`Mengen in ${item.unit}. Abweichungen erscheinen im Differenzprotokoll.`}>
        <form onSubmit={save} className="space-y-3 px-5 pb-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Laut Lieferschein" htmlFor={fid("exp")}>
              <Input id={fid("exp")} inputMode="decimal" value={v.expectedQuantity} onChange={(e) => setV({ ...v, expectedQuantity: e.target.value })} placeholder="leer = unbekannt" />
              <FieldError errors={errors} name="expectedQuantity" />
            </Field>
            <Field label="Geliefert (gut)" htmlFor={fid("rec")}>
              <Input id={fid("rec")} inputMode="decimal" value={v.receivedQuantity} onChange={(e) => setV({ ...v, receivedQuantity: e.target.value })} />
              <FieldError errors={errors} name="receivedQuantity" />
            </Field>
            <Field label="Beschädigt" htmlFor={fid("dmg")}>
              <Input id={fid("dmg")} inputMode="decimal" value={v.damagedQuantity} onChange={(e) => setV({ ...v, damagedQuantity: e.target.value })} />
              <FieldError errors={errors} name="damagedQuantity" />
            </Field>
          </div>
          <Field label="Lagerplatz" htmlFor={fid("loc")}>
            <NativeSelect id={fid("loc")} value={v.locationId} onChange={(e) => setV({ ...v, locationId: e.target.value })}>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
            </NativeSelect>
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={v.rejected} onChange={(e) => setV({ ...v, rejected: e.target.checked })} /> Ware zurückweisen (wird nicht eingebucht)
          </label>
          <Field label="Notiz" htmlFor={fid("note")}>
            <Input id={fid("note")} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} maxLength={300} />
          </Field>
          {error && <Alert variant="danger">{error}</Alert>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Speichern</Button>
            <Button type="button" variant="outline" onClick={remove} disabled={busy}><Trash2 /> Position entfernen</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Wareneingang buchen: Bestand, Preisschilder und Einräumaufgaben in einem Schritt */
export function PostReceiptButton({ receiptId, lines, differences }: { receiptId: string; lines: number; differences: number }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  async function post() {
    setBusy(true);
    setMsg(null);
    const r = await apiCall<{ warnings: { message: string }[] }>(`/api/v1/goods-receipts/${receiptId}/post`, { body: {} });
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: r.message });
    setMsg({ ok: true, text: r.data.warnings.length ? `Gebucht. Hinweise: ${r.data.warnings.map((w) => w.message).join(" ")}` : "Gebucht." });
    router.refresh();
  }
  return (
    <div className="space-y-2">
      <Button variant="accent" size="lg" onClick={post} disabled={busy || lines === 0}>
        {busy ? <Loader2 className="animate-spin" /> : <PackageCheck />} Wareneingang buchen
      </Button>
      {differences > 0 && <p className="text-xs text-muted-foreground">{differences} Abweichung(en) werden im Differenzprotokoll festgehalten.</p>}
      {msg && <Alert variant={msg.ok ? "success" : "danger"}>{msg.text}</Alert>}
    </div>
  );
}

/** Entwurf verwerfen oder gebuchten Wareneingang stornieren (Gegenbuchung) */
export function CancelReceiptButton({ receiptId, posted }: { receiptId: string; posted: boolean }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await apiCall(`/api/v1/goods-receipts/${receiptId}/cancel`, { body: { reason } });
    setBusy(false);
    if (!r.ok) return setError(r.fieldErrors.reason?.join(" ") ?? r.message);
    setOpen(false);
    router.refresh();
  }
  const title = posted ? "Wareneingang stornieren" : "Entwurf verwerfen";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline"><X /> {title}</Button>
      </DialogTrigger>
      <DialogContent title={title} description={posted ? "Der Bestand wird per Gegenbuchung zurückgenommen. Die ursprüngliche Buchung bleibt im Journal sichtbar." : "Der Entwurf wird nicht gebucht."}>
        <form onSubmit={submit} className="space-y-3 px-5 pb-5">
          <Field label="Grund" htmlFor={`cancel-${receiptId}`}>
            <Input id={`cancel-${receiptId}`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} autoFocus />
          </Field>
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" variant="danger" disabled={busy}>{busy && <Loader2 className="animate-spin" />} {title}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Einräumen bestätigen */
export function PutawayDoneButton({ taskId, label }: { taskId: string; label: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function done() {
    setBusy(true);
    const r = await apiCall(`/api/v1/goods-receipts/putaway/${taskId}`, { body: {} });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    router.refresh();
  }
  return (
    <span className="inline-flex items-center gap-2">
      <Button size="sm" variant="outline" onClick={done} disabled={busy} aria-label={`${label} eingeräumt`}>
        {busy ? <Loader2 className="animate-spin" /> : <Check />} Eingeräumt
      </Button>
      {error && <Badge variant="danger">{error}</Badge>}
    </span>
  );
}

export function PrintButton() {
  return (
    <Button variant="outline" onClick={() => window.print()} className="print:hidden"><Printer /> Protokoll drucken</Button>
  );
}

