"use client";
import { ClipboardCheck, Loader2, RotateCcw, ScanLine, X } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Field, FieldError, type Option } from "@/components/inventory/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Checkbox, Input, NativeSelect } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";
import { INVENTORY_KIND_LABELS } from "@/modules/inventory/labels";

type LocationOpt = Option & { warehouseId: string };

/** Inventur anlegen: Stichtag ist der Zeitpunkt des Anlegens, die Lagerplätze werden gesperrt. */
export function SessionCreateForm({ warehouses, locations, categories }: { warehouses: Option[]; locations: LocationOpt[]; categories: Option[] }) {
  const router = useRouter();
  const [title, setTitle] = React.useState("");
  const [kind, setKind] = React.useState<"FULL" | "PARTIAL">("PARTIAL");
  const [warehouseId, setWarehouseId] = React.useState(warehouses[0]?.id ?? "");
  const [locationIds, setLocationIds] = React.useState<string[]>([]);
  const [categoryId, setCategoryId] = React.useState("");
  const [blind, setBlind] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const whLocations = locations.filter((l) => l.warehouseId === warehouseId);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setError(null);
    const r = await apiCall<{ id: string }>("/api/v1/stocktaking", { body: { title, kind, warehouseId, locationIds: kind === "PARTIAL" ? locationIds : [], categoryId: kind === "PARTIAL" ? categoryId : "", blind } });
    setBusy(false);
    if (!r.ok) {
      setErrors(r.fieldErrors);
      return setError(r.message);
    }
    router.push(`/stocktaking/${r.data.id}`);
  }

  return (
    <form onSubmit={submit} className="space-y-3" aria-label="Inventur anlegen">
      <Field label="Bezeichnung" htmlFor="st-title">
        <Input id="st-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="z. B. Jahresinventur 2026" />
        <FieldError errors={errors} name="title" />
      </Field>
      <Field label="Art" htmlFor="st-kind">
        <NativeSelect id="st-kind" value={kind} onChange={(e) => setKind(e.target.value as "FULL" | "PARTIAL")}>
          {(["PARTIAL", "FULL"] as const).map((k) => <option key={k} value={k}>{INVENTORY_KIND_LABELS[k]}</option>)}
        </NativeSelect>
      </Field>
      <Field label="Lager" htmlFor="st-wh">
        <NativeSelect id="st-wh" value={warehouseId} onChange={(e) => { setWarehouseId(e.target.value); setLocationIds([]); }}>
          {warehouses.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
        </NativeSelect>
        <FieldError errors={errors} name="warehouseId" />
      </Field>
      {kind === "PARTIAL" && (
        <>
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">Lagerplätze</legend>
            <div className="flex max-h-40 flex-wrap gap-x-4 gap-y-1 overflow-auto rounded-md border p-2">
              {whLocations.length === 0 && <span className="text-sm text-muted-foreground">Keine Lagerplätze in diesem Lager.</span>}
              {whLocations.map((l) => (
                <label key={l.id} className="flex items-center gap-1.5 text-sm">
                  <Checkbox checked={locationIds.includes(l.id)} onChange={(e) => setLocationIds((ids) => (e.target.checked ? [...ids, l.id] : ids.filter((x) => x !== l.id)))} />
                  {l.label}
                </label>
              ))}
            </div>
            <FieldError errors={errors} name="locationIds" />
          </fieldset>
          <Field label="Warengruppe (optional)" htmlFor="st-cat" hint="Ohne Lagerplatzauswahl werden alle Plätze des Lagers für diese Warengruppe gezählt.">
            <NativeSelect id="st-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">Alle Warengruppen</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </NativeSelect>
          </Field>
        </>
      )}
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={blind} onChange={(e) => setBlind(e.target.checked)} /> Blindzählung (Zählende sehen den Buchbestand nicht)
      </label>
      <p className="text-xs text-muted-foreground">Stichtag ist der Moment des Anlegens. Bis zur Buchung sind die betroffenen Lagerplätze für andere Buchungen gesperrt.</p>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" variant="accent" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Inventur starten</Button>
    </form>
  );
}

/** Zählen: Lagerplatz wählen, Artikel scannen, Menge eingeben (Setzen oder Hinzuzählen) */
export function CountPanel({ sessionId, locations }: { sessionId: string; locations: Option[] }) {
  const router = useRouter();
  const codeRef = React.useRef<HTMLInputElement>(null);
  const [locationId, setLocationId] = React.useState(locations[0]?.id ?? "");
  const [code, setCode] = React.useState("");
  const [quantity, setQuantity] = React.useState("");
  const [mode, setMode] = React.useState<"SET" | "ADD">("SET");
  const [busy, setBusy] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = await apiCall<{ message: string }>(`/api/v1/stocktaking/${sessionId}/count`, { body: { code, locationId, quantity, mode } });
    setBusy(false);
    if (!r.ok) setFeedback({ ok: false, text: r.fieldErrors.quantity?.join(" ") ?? r.fieldErrors.code?.join(" ") ?? r.message });
    else {
      setFeedback({ ok: true, text: r.data.message });
      setCode("");
      setQuantity("");
      router.refresh();
    }
    codeRef.current?.focus();
  }

  return (
    <form onSubmit={submit} className="space-y-3" aria-label="Zählung erfassen">
      <Field label="Lagerplatz" htmlFor="cnt-loc">
        <NativeSelect id="cnt-loc" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </NativeSelect>
      </Field>
      <Field label="Barcode oder Artikelnummer" htmlFor="cnt-code">
        <Input id="cnt-code" ref={codeRef} value={code} onChange={(e) => setCode(e.target.value)} autoFocus autoComplete="off" />
      </Field>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3">
        <Field label="Gezählte Menge" htmlFor="cnt-qty">
          <Input id="cnt-qty" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        </Field>
        <NativeSelect aria-label="Zählweise" value={mode} onChange={(e) => setMode(e.target.value as "SET" | "ADD")}>
          <option value="SET">ersetzt bisherige Zählung</option>
          <option value="ADD">zur Zählung hinzu</option>
        </NativeSelect>
      </div>
      <Button type="submit" size="lg" disabled={busy || !code.trim() || quantity.trim() === ""}>{busy ? <Loader2 className="animate-spin" /> : <ScanLine />} Zählung speichern</Button>
      {feedback && <Alert variant={feedback.ok ? "success" : "danger"}>{feedback.text}</Alert>}
    </form>
  );
}

/** Auswahl für Nachzählung (Checkboxen in der Tabelle hängen per form-Attribut an diesem Formular) */
export function RecountForm({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const itemIds = new FormData(e.currentTarget).getAll("itemId").map(String);
    setBusy(true);
    const r = await apiCall<{ updated: number }>(`/api/v1/stocktaking/${sessionId}/recount`, { body: { itemIds } });
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: r.fieldErrors.itemIds?.join(" ") ?? r.message });
    setMsg({ ok: true, text: `${r.data.updated} Position(en) zur Nachzählung freigegeben.` });
    router.refresh();
  }
  return (
    <form id="recount-form" onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <Button type="submit" variant="outline" size="sm" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <RotateCcw />} Markierte nachzählen lassen</Button>
      {msg && <span className={msg.ok ? "text-sm text-success" : "text-sm text-danger"}>{msg.text}</span>}
    </form>
  );
}

/** Inventurdifferenzen buchen */
export function PostSessionForm({ sessionId, uncounted, needsSecondPerson, isCreator }: { sessionId: string; uncounted: number; needsSecondPerson: boolean; isCreator: boolean }) {
  const router = useRouter();
  const [zeroUncounted, setZeroUncounted] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await apiCall(`/api/v1/stocktaking/${sessionId}/post`, { body: { zeroUncounted } });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    router.refresh();
  }
  return (
    <form onSubmit={submit} className="space-y-3" aria-label="Inventur buchen">
      {uncounted > 0 && (
        <label className="flex items-start gap-2 text-sm">
          <Checkbox checked={zeroUncounted} onChange={(e) => setZeroUncounted(e.target.checked)} className="mt-0.5" />
          <span>{uncounted} ungezählte Position(en) mit Menge 0 buchen. Ohne Haken lässt sich nur buchen, wenn alles gezählt ist.</span>
        </label>
      )}
      {needsSecondPerson && isCreator && <Alert variant="warning">Der Differenzwert liegt über der Schwelle. Eine zweite Person mit Inventurrechten muss buchen (Vier-Augen-Prinzip).</Alert>}
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" variant="accent" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <ClipboardCheck />} Differenzen buchen und Sperre aufheben</Button>
    </form>
  );
}

export function CancelSessionButton({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function cancel() {
    setBusy(true);
    const r = await apiCall(`/api/v1/stocktaking/${sessionId}`, { method: "DELETE" });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setOpen(false);
    router.refresh();
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline"><X /> Inventur abbrechen</Button>
      </DialogTrigger>
      <DialogContent title="Inventur abbrechen" description="Es wird nichts gebucht. Die Zählungen bleiben zur Nachvollziehbarkeit gespeichert, die Sperre der Lagerplätze wird aufgehoben.">
        <div className="space-y-3 px-5 pb-5">
          {error && <Alert variant="danger">{error}</Alert>}
          <Button variant="danger" onClick={cancel} disabled={busy}>{busy && <Loader2 className="animate-spin" />} Abbrechen bestätigen</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
