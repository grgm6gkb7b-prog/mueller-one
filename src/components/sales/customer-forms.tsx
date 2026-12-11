"use client";
import { Loader2, Pencil, Plus, Save, Search, X } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Field, FieldError } from "@/components/inventory/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Checkbox, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";
import { CUSTOMER_TYPE_LABELS } from "@/modules/sales/labels";

type Errors = Record<string, string[]>;
export type CustomerFormValues = {
  type: "PRIVATE" | "BUSINESS";
  name: string;
  contactPerson: string | null;
  email: string | null;
  phone: string | null;
  street: string | null;
  postalCode: string | null;
  city: string | null;
  country: string;
  vatId: string | null;
  note: string | null;
  isActive: boolean;
};
export type PickedCustomer = { id: string; customerNumber: string; name: string; city: string | null };

const EMPTY: CustomerFormValues = { type: "PRIVATE", name: "", contactPerson: null, email: null, phone: null, street: null, postalCode: null, city: null, country: "DE", vatId: null, note: null, isActive: true };
type TextKey = Exclude<keyof CustomerFormValues, "isActive" | "type">;

/** Kunden anlegen oder bearbeiten (mit Versionsprüfung) */
function CustomerForm({ initial, id, version, onDone, compact }: { initial: CustomerFormValues; id?: string; version?: number; onDone: (c: PickedCustomer) => void; compact?: boolean }) {
  const [v, setV] = React.useState<Record<string, string | boolean>>(() => Object.fromEntries(Object.entries(initial).map(([k, x]) => [k, typeof x === "boolean" ? x : x === null ? "" : String(x)])));
  const [errors, setErrors] = React.useState<Errors>({});
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const p = id ? "cus-edit" : compact ? "cus-quick" : "cus-new";
  const field = (k: TextKey, label: string, opts: { hint?: string; type?: string } = {}) => (
    <Field label={label} htmlFor={`${p}-${k}`} hint={opts.hint}>
      <Input id={`${p}-${k}`} type={opts.type} value={String(v[k] ?? "")} onChange={(e) => setV({ ...v, [k]: e.target.value })} aria-invalid={errors[k] ? true : undefined} />
      <FieldError errors={errors} name={k} />
    </Field>
  );
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    setBusy(true);
    setErrors({});
    setError(null);
    const r = await apiCall<PickedCustomer>(id ? `/api/v1/customers/${id}` : "/api/v1/customers", { method: id ? "PATCH" : "POST", body: { ...v, ...(id ? { version } : {}) } });
    setBusy(false);
    if (!r.ok) {
      setErrors(r.fieldErrors);
      setError(r.message);
      return;
    }
    onDone(r.data);
  }
  return (
    <form aria-label={id ? "Kunde bearbeiten" : "Kunde anlegen"} className="space-y-4" onSubmit={submit} noValidate>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Kundenart" htmlFor={`${p}-type`}>
          <NativeSelect id={`${p}-type`} value={String(v.type)} onChange={(e) => setV({ ...v, type: e.target.value })}>
            {Object.entries(CUSTOMER_TYPE_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </NativeSelect>
        </Field>
        {field("name", v.type === "BUSINESS" ? "Firma" : "Name")}
        {v.type === "BUSINESS" && field("contactPerson", "Ansprechpartner")}
        {field("phone", "Telefon", { hint: "für die Abholbenachrichtigung" })}
        {field("email", "E-Mail", { type: "email" })}
        {field("street", "Straße")}
        <div className="grid grid-cols-[6rem_1fr] gap-2">
          {field("postalCode", "PLZ")}
          {field("city", "Ort")}
        </div>
        {!compact && field("country", "Land (ISO)", { hint: "z. B. DE, AT" })}
        {v.type === "BUSINESS" && field("vatId", "USt-IdNr.", { hint: "z. B. DE123456789" })}
      </div>
      {!compact && (
        <Field label="Notiz" htmlFor={`${p}-note`}>
          <Textarea id={`${p}-note`} rows={2} value={String(v.note ?? "")} onChange={(e) => setV({ ...v, note: e.target.value })} />
          <FieldError errors={errors} name="note" />
        </Field>
      )}
      {id && (
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={Boolean(v.isActive)} onChange={(e) => setV({ ...v, isActive: e.target.checked })} /> Aktiv (für neue Aufträge auswählbar)
        </label>
      )}
      <FieldError errors={errors} name="isActive" />
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" variant="accent" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : id ? <Save /> : <Plus />} {id ? "Speichern" : "Kunde anlegen"}</Button>
    </form>
  );
}

export function CustomerCreateForm() {
  const router = useRouter();
  return <CustomerForm initial={EMPTY} onDone={(c) => router.push(`/customers/${c.id}`)} />;
}

export function CustomerEditDialog({ id, version, initial }: { id: string; version: number; initial: CustomerFormValues }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline"><Pencil /> Bearbeiten</Button>
      </DialogTrigger>
      <DialogContent title="Kunde bearbeiten" className="max-h-[80vh] max-w-3xl overflow-y-auto">
        <CustomerForm
          key={version}
          id={id}
          version={version}
          initial={initial}
          onDone={() => {
            setOpen(false);
            router.refresh();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

/** Kunde suchen (Name, Nummer, Telefon, Ort) oder direkt neu anlegen */
export function CustomerSelect({ value, onChange, id, canCreate }: { value: PickedCustomer | null; onChange: (c: PickedCustomer | null) => void; id?: string; canCreate: boolean }) {
  const [q, setQ] = React.useState("");
  const [hits, setHits] = React.useState<PickedCustomer[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState(false);

  async function search() {
    const term = q.trim();
    if (!term) return;
    setBusy(true);
    setError(null);
    const r = await apiCall<{ items: PickedCustomer[] }>(`/api/v1/customers?limit=8&q=${encodeURIComponent(term)}`);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    if (r.data.items.length === 1) {
      onChange(r.data.items[0]);
      setQ("");
      setHits(null);
    } else setHits(r.data.items);
  }

  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/50 px-3 py-2 text-sm">
        <span><span className="font-mono text-xs">{value.customerNumber}</span> {value.name}{value.city ? `, ${value.city}` : ""}</span>
        <button type="button" className="rounded p-1 hover:bg-card" aria-label="Kunde ändern" onClick={() => onChange(null)}><X className="size-4" /></button>
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      <div className="flex gap-2">
        <Input
          id={id}
          aria-label="Kunde suchen"
          placeholder="Name, Kundennummer, Telefon oder Ort"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              search();
            }
          }}
        />
        <Button type="button" variant="outline" onClick={search} disabled={busy || !q.trim()}>{busy ? <Loader2 className="animate-spin" /> : <Search />} Suchen</Button>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      {hits && hits.length === 0 && <p className="text-sm text-muted-foreground">Kein Kunde gefunden.</p>}
      {hits && hits.length > 0 && (
        <ul className="max-h-48 overflow-auto rounded-md border text-sm">
          {hits.map((h) => (
            <li key={h.id}>
              <button type="button" className="w-full px-3 py-1.5 text-left hover:bg-muted" onClick={() => { onChange(h); setHits(null); setQ(""); }}>
                <span className="font-mono text-xs">{h.customerNumber}</span> {h.name}{h.city ? `, ${h.city}` : ""}
              </button>
            </li>
          ))}
        </ul>
      )}
      {canCreate && (
        <Dialog open={creating} onOpenChange={setCreating}>
          <DialogTrigger asChild>
            <Button type="button" size="sm" variant="ghost"><Plus /> Neuer Kunde</Button>
          </DialogTrigger>
          <DialogContent title="Neuen Kunden anlegen" description="Nur die Angaben, die für Auftrag und Abholung nötig sind." className="max-h-[80vh] max-w-2xl overflow-y-auto">
            <div className="px-5 pb-5">
              <CustomerForm
                compact
                initial={{ ...EMPTY, name: q.trim() }}
                onDone={(c) => {
                  onChange(c);
                  setCreating(false);
                  setQ("");
                  setHits(null);
                }}
              />
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
