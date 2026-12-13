"use client";
import { Eye, Loader2, Pencil, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Field, FieldError } from "@/components/inventory/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Checkbox, Input } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";

type Errors = Record<string, string[]>;

function useForm(onDone: () => void) {
  const [errors, setErrors] = React.useState<Errors>({});
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  async function send<T>(url: string, method: "PATCH" | "POST", body: unknown): Promise<T | null> {
    setBusy(true);
    setErrors({});
    setError(null);
    const r = await apiCall<T>(url, { method, body });
    setBusy(false);
    if (!r.ok) {
      setErrors(r.fieldErrors);
      setError(r.message);
      return null;
    }
    onDone();
    return r.data;
  }
  return { errors, error, busy, send, setError };
}

export type StoreValues = { name: string; street: string | null; postalCode: string | null; city: string | null; country: string; isActive: boolean };

export function StoreEditDialog({ id, code, initial }: { id: string; code: string; initial: StoreValues }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState({ ...initial, street: initial.street ?? "", postalCode: initial.postalCode ?? "", city: initial.city ?? "" });
  const { errors, error, busy, send } = useForm(() => {
    setOpen(false);
    router.refresh();
  });
  const f = (k: "name" | "street" | "postalCode" | "city" | "country", label: string, cls?: string) => (
    <div className={cls}>
      <Field label={label} htmlFor={`store-${id}-${k}`}>
        <Input id={`store-${id}-${k}`} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} aria-invalid={errors[k] ? true : undefined} />
        <FieldError errors={errors} name={k} />
      </Field>
    </div>
  );
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="ghost" size="sm" aria-label={`Markt ${code} bearbeiten`}><Pencil className="size-4" aria-hidden />Bearbeiten</Button></DialogTrigger>
      <DialogContent title={`Markt ${code} bearbeiten`} className="max-w-lg">
        <form className="space-y-3 p-5" noValidate onSubmit={(e) => { e.preventDefault(); void send(`/api/v1/inventory/stores/${id}`, "PATCH", v); }}>
          {error && <Alert variant="danger">{error}</Alert>}
          <p className="text-sm text-muted-foreground">Das Kürzel {code} bleibt unverändert, weil es auf Belegen und Etiketten steht.</p>
          {f("name", "Name")}
          {f("street", "Straße und Hausnummer")}
          <div className="grid grid-cols-[7rem_1fr_5rem] gap-2">{f("postalCode", "PLZ")}{f("city", "Ort")}{f("country", "Land")}</div>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={v.isActive} onChange={(e) => setV({ ...v, isActive: e.target.checked })} /> Markt aktiv</label>
          <FieldError errors={errors} name="isActive" />
          <Button type="submit" disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}Speichern</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function WarehouseEditDialog({ id, label, initial }: { id: string; label: string; initial: { name: string; isActive: boolean } }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState(initial);
  const { errors, error, busy, send } = useForm(() => {
    setOpen(false);
    router.refresh();
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="ghost" size="sm" aria-label={`Lager ${label} bearbeiten`}><Pencil className="size-4" aria-hidden />Bearbeiten</Button></DialogTrigger>
      <DialogContent title={`Lager ${label} bearbeiten`} className="max-w-md">
        <form className="space-y-3 p-5" noValidate onSubmit={(e) => { e.preventDefault(); void send(`/api/v1/inventory/warehouses/${id}`, "PATCH", v); }}>
          {error && <Alert variant="danger">{error}</Alert>}
          <Field label="Name" htmlFor={`wh-${id}-name`}>
            <Input id={`wh-${id}-name`} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} aria-invalid={errors.name ? true : undefined} />
            <FieldError errors={errors} name="name" />
          </Field>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={v.isActive} onChange={(e) => setV({ ...v, isActive: e.target.checked })} /> Lager aktiv</label>
          <Button type="submit" disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}Speichern</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type SeriesResult = { warehouseLabel: string; codes: { code: string; exists: boolean }[]; toCreate: number; created: number };

/** Lagerplätze in Serie: erst Vorschau, dann anlegen */
export function LocationSeriesDialog({ warehouseId, label }: { warehouseId: string; label: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState({ aisleFrom: "A", aisleTo: "A", rackFrom: "1", rackTo: "5", levelFrom: "1", levelTo: "4", zone: "" });
  const [preview, setPreview] = React.useState<SeriesResult | null>(null);
  const [done, setDone] = React.useState<number | null>(null);
  const { errors, error, busy, send } = useForm(() => undefined);
  const body = (p: boolean) => ({ warehouseId, ...v, preview: p });
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setV({ ...v, [k]: e.target.value });
    setPreview(null);
  };
  const num = (k: keyof typeof v, lbl: string, hint?: string) => (
    <Field label={lbl} htmlFor={`ser-${warehouseId}-${k}`} hint={hint}>
      <Input id={`ser-${warehouseId}-${k}`} value={v[k]} onChange={set(k)} inputMode={k.startsWith("aisle") || k === "zone" ? undefined : "numeric"} aria-invalid={errors[k] ? true : undefined} />
      <FieldError errors={errors} name={k} />
    </Field>
  );
  const shown = preview?.codes ?? [];
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setPreview(null); setDone(null); if (done) router.refresh(); } }}>
      <DialogTrigger asChild><Button variant="outline" size="sm"><Plus className="size-4" aria-hidden />Lagerplätze in Serie</Button></DialogTrigger>
      <DialogContent title={`Lagerplätze in Serie für ${label}`} className="max-h-[85vh] max-w-xl overflow-y-auto">
        <form className="space-y-3 p-5" noValidate onSubmit={async (e) => {
          e.preventDefault();
          if (!preview) {
            setPreview(await send<SeriesResult>("/api/v1/inventory/location-series", "POST", body(true)));
            return;
          }
          const r = await send<SeriesResult>("/api/v1/inventory/location-series", "POST", body(false));
          if (r) {
            setDone(r.created);
            setPreview(r);
          }
        }}>
          <p className="text-sm text-muted-foreground">Nummern nach dem Schema Gang-Regal-Fach, z. B. A-01-01. Gänge als Buchstaben oder Zahlen; Fach leer lassen für Gang-Regal. Vorhandene Plätze werden übersprungen.</p>
          {error && <Alert variant="danger">{error}</Alert>}
          {done !== null && <Alert variant="success">{done} {done === 1 ? "Lagerplatz" : "Lagerplätze"} angelegt.</Alert>}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {num("aisleFrom", "Gang von")}
            {num("aisleTo", "Gang bis")}
            {num("zone", "Zone", "optional")}
            {num("rackFrom", "Regal von")}
            {num("rackTo", "Regal bis")}
            <span className="hidden sm:block" />
            {num("levelFrom", "Fach von", "optional")}
            {num("levelTo", "Fach bis", "optional")}
          </div>
          {preview && (
            <div className="rounded-md border p-3 text-sm" aria-live="polite">
              <p className="font-medium">{preview.codes.length.toLocaleString("de-DE")} Lagerplätze von {preview.codes[0]?.code} bis {preview.codes.at(-1)?.code}{preview.codes.length - preview.toCreate > 0 && `, davon ${preview.codes.length - preview.toCreate} schon vorhanden`}.</p>
              <ul className="mt-2 flex max-h-40 flex-wrap gap-1 overflow-y-auto" aria-label="Vorschau der Lagerplätze">
                {shown.slice(0, 200).map((c) => <li key={c.code} className={c.exists ? "rounded bg-muted px-1.5 font-mono text-xs text-muted-foreground line-through" : "rounded bg-accent-soft px-1.5 font-mono text-xs"}>{c.code}</li>)}
                {shown.length > 200 && <li className="text-xs text-muted-foreground">… und {shown.length - 200} weitere</li>}
              </ul>
            </div>
          )}
          <div className="flex gap-2">
            {!preview ? (
              <Button type="submit" disabled={busy}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Eye className="size-4" aria-hidden />}Vorschau</Button>
            ) : done === null ? (
              <Button type="submit" disabled={busy || preview.toCreate === 0}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{preview.toCreate.toLocaleString("de-DE")} Lagerplätze anlegen</Button>
            ) : null}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
