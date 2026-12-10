"use client";
import { Loader2, Pencil, Plus, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Field, FieldError } from "@/components/inventory/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Checkbox, Input, Textarea } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";

type Errors = Record<string, string[]>;
export type SupplierFormValues = {
  supplierNumber: string;
  name: string;
  contactPerson: string | null;
  email: string | null;
  orderEmail: string | null;
  phone: string | null;
  street: string | null;
  postalCode: string | null;
  city: string | null;
  country: string;
  gln: string | null;
  customerNumber: string | null;
  minOrderValue: string | null;
  freeFreightFrom: string | null;
  leadTimeDays: number | null;
  paymentTerms: string | null;
  note: string | null;
  isActive: boolean;
};

const EMPTY: SupplierFormValues = { supplierNumber: "", name: "", contactPerson: null, email: null, orderEmail: null, phone: null, street: null, postalCode: null, city: null, country: "DE", gln: null, customerNumber: null, minOrderValue: null, freeFreightFrom: null, leadTimeDays: null, paymentTerms: null, note: null, isActive: true };

type TextKey = Exclude<keyof SupplierFormValues, "isActive" | "leadTimeDays">;

/** Lieferant anlegen oder bearbeiten (mit Versionsprüfung) */
function SupplierForm({ initial, id, version, onDone }: { initial: SupplierFormValues; id?: string; version?: number; onDone: (id: string) => void }) {
  const [v, setV] = React.useState<Record<string, string | boolean>>(() =>
    Object.fromEntries(
      Object.entries(initial).map(([k, x]) => [k, typeof x === "boolean" ? x : x === null ? "" : k === "minOrderValue" || k === "freeFreightFrom" ? Number(x).toFixed(2).replace(".", ",") : String(x)]),
    ),
  );
  const [errors, setErrors] = React.useState<Errors>({});
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const p = id ? "sup-edit" : "sup-new";
  const field = (k: TextKey, label: string, opts: { hint?: string; type?: string; inputMode?: "decimal" | "numeric" } = {}) => (
    <Field label={label} htmlFor={`${p}-${k}`} hint={opts.hint}>
      <Input id={`${p}-${k}`} type={opts.type} inputMode={opts.inputMode} value={String(v[k] ?? "")} onChange={(e) => setV({ ...v, [k]: e.target.value })} aria-invalid={errors[k] ? true : undefined} />
      <FieldError errors={errors} name={k} />
    </Field>
  );
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setError(null);
    const body = { ...v, ...(id ? { version } : {}) };
    const r = await apiCall<{ id: string }>(id ? `/api/v1/suppliers/${id}` : "/api/v1/suppliers", { method: id ? "PATCH" : "POST", body });
    setBusy(false);
    if (!r.ok) {
      setErrors(r.fieldErrors);
      setError(r.message);
      return;
    }
    onDone(r.data.id);
  }
  return (
    <form aria-label={id ? "Lieferant bearbeiten" : "Lieferant anlegen"} className="space-y-4" onSubmit={submit} noValidate>
      <div className="grid gap-3 sm:grid-cols-2">
        {field("supplierNumber", "Lieferantennummer")}
        {field("name", "Name")}
        {field("contactPerson", "Ansprechpartner")}
        {field("phone", "Telefon")}
        {field("email", "E-Mail", { type: "email" })}
        {field("orderEmail", "E-Mail für Bestellungen", { type: "email", hint: "Leer: allgemeine E-Mail" })}
        {field("street", "Straße")}
        <div className="grid grid-cols-[6rem_1fr] gap-2">
          {field("postalCode", "PLZ")}
          {field("city", "Ort")}
        </div>
        {field("country", "Land (ISO)", { hint: "z. B. DE, AT" })}
        {field("gln", "GLN", { inputMode: "numeric", hint: "13-stellig, für EDI" })}
        {field("customerNumber", "Unsere Kundennummer", { hint: "Erscheint auf dem Bestellschein" })}
        {field("paymentTerms", "Zahlungsbedingungen", { hint: "z. B. 30 Tage netto, 14 Tage 2 % Skonto" })}
        {field("minOrderValue", "Mindestbestellwert € netto", { inputMode: "decimal" })}
        {field("freeFreightFrom", "Frachtfrei ab € netto", { inputMode: "decimal" })}
        <Field label="Lieferzeit in Tagen" htmlFor={`${p}-leadTimeDays`} hint="Standard, wenn am Artikel nichts gepflegt ist">
          <Input id={`${p}-leadTimeDays`} inputMode="numeric" value={String(v.leadTimeDays ?? "")} onChange={(e) => setV({ ...v, leadTimeDays: e.target.value })} aria-invalid={errors.leadTimeDays ? true : undefined} />
          <FieldError errors={errors} name="leadTimeDays" />
        </Field>
      </div>
      <Field label="Notiz" htmlFor={`${p}-note`}>
        <Textarea id={`${p}-note`} rows={2} value={String(v.note ?? "")} onChange={(e) => setV({ ...v, note: e.target.value })} />
        <FieldError errors={errors} name="note" />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={Boolean(v.isActive)} onChange={(e) => setV({ ...v, isActive: e.target.checked })} /> Aktiv (für neue Bestellungen auswählbar)
      </label>
      <FieldError errors={errors} name="isActive" />
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" variant="accent" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : id ? <Save /> : <Plus />} {id ? "Speichern" : "Lieferant anlegen"}</Button>
    </form>
  );
}

export function SupplierCreateForm() {
  const router = useRouter();
  return <SupplierForm initial={EMPTY} onDone={(id) => router.push(`/suppliers/${id}`)} />;
}

export function SupplierEditDialog({ id, version, initial }: { id: string; version: number; initial: SupplierFormValues }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline"><Pencil /> Bearbeiten</Button>
      </DialogTrigger>
      <DialogContent title="Lieferant bearbeiten" className="max-h-[80vh] max-w-3xl overflow-y-auto">
        <SupplierForm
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
