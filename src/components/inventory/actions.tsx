"use client";
import { Loader2, PackageOpen, Undo2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Checkbox, Input, NativeSelect } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";
import { NEGATIVE_POLICY_LABELS, RECEIPT_LABEL_MODE_LABELS } from "@/modules/inventory/labels";
import { Field, FieldError, newKey, ProductSelect, type Option, type PickedProduct } from "./shared";

/** Storno einer manuellen Buchung (Gegenbuchung) mit Pflichtgrund */
export function ReverseButton({ postingId, label }: { postingId: string; label: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await apiCall(`/api/v1/inventory/postings/${postingId}/reverse`, { body: { reason } });
    setBusy(false);
    if (!r.ok) return setError(r.fieldErrors.reason?.join(" ") ?? r.message);
    setOpen(false);
    router.refresh();
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" aria-label={`${label} stornieren`}><Undo2 /> Storno</Button>
      </DialogTrigger>
      <DialogContent title="Buchung stornieren" description={`${label}. Es wird eine Gegenbuchung angelegt; die ursprüngliche Buchung bleibt sichtbar.`}>
        <form onSubmit={submit} className="space-y-3 px-5 pb-5">
          <Field label="Grund" htmlFor={`rev-${postingId}`}>
            <Input id={`rev-${postingId}`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} autoFocus />
          </Field>
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" variant="danger" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Stornieren</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Ware reservieren */
export function ReservationForm({ locations, initialProduct }: { locations: Option[]; initialProduct: PickedProduct | null }) {
  const router = useRouter();
  const [product, setProduct] = React.useState<PickedProduct | null>(initialProduct);
  const [locationId, setLocationId] = React.useState(locations[0]?.id ?? "");
  const [quantity, setQuantity] = React.useState("");
  const [reference, setReference] = React.useState("");
  const [expires, setExpires] = React.useState("");
  const [key, setKey] = React.useState(newKey);
  const [busy, setBusy] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string[]>>({});
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setMsg(null);
    const expiresAt = expires ? new Date(`${expires}T23:59:00`).toISOString() : null;
    const r = await apiCall<{ replayed: boolean }>("/api/v1/inventory/reservations", { body: { idempotencyKey: key, productId: product?.id ?? "", locationId, quantity, reference, expiresAt } });
    setBusy(false);
    if (!r.ok) {
      setErrors(r.fieldErrors);
      return setMsg({ ok: false, text: r.message });
    }
    setMsg({ ok: true, text: r.data.replayed ? "Bereits reserviert (keine Doppelreservierung)." : "Reserviert." });
    setKey(newKey());
    setQuantity("");
    setReference("");
    router.refresh();
  }
  return (
    <form onSubmit={submit} className="space-y-3" aria-label="Ware reservieren">
      <Field label="Artikel"><ProductSelect value={product} onChange={setProduct} /><FieldError errors={errors} name="productId" /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Lagerplatz" htmlFor="res-loc">
          <NativeSelect id="res-loc" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Menge" htmlFor="res-qty"><Input id="res-qty" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} /><FieldError errors={errors} name="quantity" /></Field>
        <Field label="Für (Kunde / Auftrag)" htmlFor="res-ref"><Input id="res-ref" maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} /><FieldError errors={errors} name="reference" /></Field>
        <Field label="Reserviert bis (optional)" htmlFor="res-exp" hint="Danach wird die Reservierung automatisch aufgelöst."><Input id="res-exp" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} /><FieldError errors={errors} name="expiresAt" /></Field>
      </div>
      {msg && <Alert variant={msg.ok ? "success" : "danger"}>{msg.text}</Alert>}
      <Button type="submit" variant="accent" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Reservieren</Button>
    </form>
  );
}

export function ReservationActions({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  async function run(action: "RELEASE" | "CONSUME") {
    setBusy(action);
    setError(null);
    const r = await apiCall(`/api/v1/inventory/reservations/${id}`, { body: { action } });
    setBusy(null);
    if (!r.ok) return setError(r.message);
    router.refresh();
  }
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run("CONSUME")}>{busy === "CONSUME" ? <Loader2 className="animate-spin" /> : <PackageOpen />} Ausgeben</Button>
      <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => run("RELEASE")}>{busy === "RELEASE" ? <Loader2 className="animate-spin" /> : <X />} Auflösen</Button>
      {error && <span className="text-xs text-danger">{error}</span>}
    </div>
  );
}

/** Bestandsregeln */
export function InventorySettingsForm({ initial, locations, readOnly }: { initial: { negativeStockPolicy: string; receiptLabelMode: string; auditApprovalThreshold: string; defaultReceivingLocationId: string | null }; locations: Option[]; readOnly: boolean }) {
  const router = useRouter();
  const [v, setV] = React.useState({ ...initial, auditApprovalThreshold: initial.auditApprovalThreshold.replace(".", ","), defaultReceivingLocationId: initial.defaultReceivingLocationId ?? "" });
  const [busy, setBusy] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string[]>>({});
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    setErrors({});
    const r = await apiCall("/api/v1/inventory/settings", { method: "PUT", body: v });
    setBusy(false);
    if (!r.ok) {
      setErrors(r.fieldErrors);
      return setMsg({ ok: false, text: r.message });
    }
    setMsg({ ok: true, text: "Gespeichert." });
    router.refresh();
  }
  return (
    <form onSubmit={submit} className="space-y-4" aria-label="Bestandsregeln">
      <fieldset disabled={readOnly} className="grid gap-4 sm:grid-cols-2">
        <Field label="Negativer freier Bestand" htmlFor="set-neg" hint="Offene Entscheidung E5. Vorgabe: erlauben mit Warnung. Reservierter, gesperrter und beschädigter Bestand kann nie negativ werden.">
          <NativeSelect id="set-neg" value={v.negativeStockPolicy} onChange={(e) => setV({ ...v, negativeStockPolicy: e.target.value })}>
            {Object.entries(NEGATIVE_POLICY_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Preisschilder beim Wareneingang" htmlFor="set-lbl">
          <NativeSelect id="set-lbl" value={v.receiptLabelMode} onChange={(e) => setV({ ...v, receiptLabelMode: e.target.value })}>
            {Object.entries(RECEIPT_LABEL_MODE_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Inventur: zweite Person ab Differenzwert (€)" htmlFor="set-thr" hint="Vorgabe zu E6: 500 €. Bewertet mit dem Einstandspreis zum Stichtag.">
          <Input id="set-thr" inputMode="decimal" value={v.auditApprovalThreshold} onChange={(e) => setV({ ...v, auditApprovalThreshold: e.target.value })} />
          <FieldError errors={errors} name="auditApprovalThreshold" />
        </Field>
        <Field label="Vorschlag Ziellagerplatz im Wareneingang" htmlFor="set-loc">
          <NativeSelect id="set-loc" value={v.defaultReceivingLocationId} onChange={(e) => setV({ ...v, defaultReceivingLocationId: e.target.value })}>
            <option value="">– kein Vorschlag –</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </NativeSelect>
        </Field>
      </fieldset>
      {msg && <Alert variant={msg.ok ? "success" : "danger"}>{msg.text}</Alert>}
      {!readOnly && <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Speichern</Button>}
    </form>
  );
}

/** Markt, Lager oder Lagerplatz anlegen */
export function StructureForm({ stores, warehouses }: { stores: Option[]; warehouses: Option[] }) {
  const router = useRouter();
  const [kind, setKind] = React.useState<"LOCATION" | "WAREHOUSE" | "STORE">(warehouses.length ? "LOCATION" : stores.length ? "WAREHOUSE" : "STORE");
  const [parent, setParent] = React.useState("");
  const [code, setCode] = React.useState("");
  const [name, setName] = React.useState("");
  const [zone, setZone] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string[]>>({});
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const parents = kind === "LOCATION" ? warehouses : kind === "WAREHOUSE" ? stores : [];
  const parentId = parent || parents[0]?.id || "";
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setMsg(null);
    const body = kind === "STORE" ? { kind, code, name } : kind === "WAREHOUSE" ? { kind, storeId: parentId, code, name } : { kind, warehouseId: parentId, code, zone };
    const r = await apiCall("/api/v1/inventory/structure", { body });
    setBusy(false);
    if (!r.ok) {
      setErrors(r.fieldErrors);
      return setMsg({ ok: false, text: r.message });
    }
    setMsg({ ok: true, text: "Angelegt." });
    setCode("");
    setName("");
    setZone("");
    router.refresh();
  }
  return (
    <form onSubmit={submit} className="grid gap-3 sm:grid-cols-[10rem_1fr_9rem_1fr_auto] sm:items-end" aria-label="Lagerstruktur anlegen">
      <Field label="Neu" htmlFor="st-kind">
        <NativeSelect id="st-kind" value={kind} onChange={(e) => { setKind(e.target.value as typeof kind); setParent(""); }}>
          <option value="LOCATION">Lagerplatz</option>
          <option value="WAREHOUSE">Lager</option>
          <option value="STORE">Markt</option>
        </NativeSelect>
      </Field>
      {kind === "STORE" ? (
        <div />
      ) : (
        <Field label={kind === "LOCATION" ? "Im Lager" : "Im Markt"} htmlFor="st-parent">
          <NativeSelect id="st-parent" value={parentId} onChange={(e) => setParent(e.target.value)}>
            {parents.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </NativeSelect>
        </Field>
      )}
      <Field label={kind === "LOCATION" ? "Lagerplatz" : "Kürzel"} htmlFor="st-code">
        <Input id="st-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder={kind === "LOCATION" ? "A-01-03" : "VK"} maxLength={30} />
      </Field>
      {kind === "LOCATION" ? (
        <Field label="Zone (optional)" htmlFor="st-zone"><Input id="st-zone" value={zone} onChange={(e) => setZone(e.target.value)} maxLength={60} placeholder="z. B. Werkzeug" /></Field>
      ) : (
        <Field label="Name" htmlFor="st-name"><Input id="st-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} /></Field>
      )}
      <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Anlegen</Button>
      {(msg || Object.keys(errors).length > 0) && (
        <div className="sm:col-span-5">
          {Object.entries(errors).map(([k, v]) => <p key={k} className="text-xs text-danger">{v.join(" ")}</p>)}
          {msg && <Alert variant={msg.ok ? "success" : "danger"}>{msg.text}</Alert>}
        </div>
      )}
    </form>
  );
}

export function LocationToggle({ id, code, isActive, zone, description }: { id: string; code?: string; isActive: boolean; zone: string | null; description: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function toggle() {
    setBusy(true);
    setError(null);
    const r = await apiCall(`/api/v1/inventory/locations/${id}`, { method: "PATCH", body: { zone, description, isActive: !isActive } });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    router.refresh();
  }
  return (
    <span className="inline-flex items-center gap-2">
      <label className="inline-flex items-center gap-1.5 text-xs">
        <Checkbox checked={isActive} disabled={busy} onChange={toggle} aria-label={code ? `Lagerplatz ${code} aktiv` : undefined} /> aktiv
      </label>
      {error && <span className="text-xs text-danger">{error}</span>}
    </span>
  );
}

