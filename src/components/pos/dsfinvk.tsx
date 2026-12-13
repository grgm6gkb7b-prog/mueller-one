"use client";

import { Download, Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Field, FieldError } from "@/components/inventory/shared";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { Input, NativeSelect } from "@/components/ui/input";
import { apiCall, downloadFile } from "@/lib/api-client";
import type { CompanyView, ExportPreview } from "@/modules/pos/dsfinvk/service";

type Errors = Record<string, string[]>;

// ─── Unternehmensdaten ───────────────────────────────────────

export function CompanyForm({ company, canEdit }: { company: CompanyView; canEdit: boolean }) {
  const router = useRouter();
  const [v, setV] = React.useState({ legalName: company.legalName, street: company.street ?? "", postalCode: company.postalCode ?? "", city: company.city ?? "", country: company.country, taxNumber: company.taxNumber ?? "", vatId: company.vatId ?? "" });
  const [busy, setBusy] = React.useState(false);
  const [errors, setErrors] = React.useState<Errors>({});
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setMsg(null);
    const r = await apiCall<CompanyView>("/api/v1/pos/company", { method: "PATCH", body: v });
    setBusy(false);
    if (!r.ok) {
      setErrors(r.fieldErrors);
      setMsg({ ok: false, text: r.message });
      return;
    }
    setMsg({ ok: true, text: "Unternehmensdaten gespeichert." });
    router.refresh();
  }
  return (
    <form aria-label="Unternehmensdaten" className="space-y-3" onSubmit={save}>
      <fieldset disabled={!canEdit || busy} className="space-y-3">
        <Field label="Firmenname (wie im Handelsregister)" htmlFor="co-name">
          <Input id="co-name" value={v.legalName} onChange={set("legalName")} maxLength={60} />
          <FieldError errors={errors} name="legalName" />
        </Field>
        <Field label="Straße und Hausnummer" htmlFor="co-street">
          <Input id="co-street" value={v.street} onChange={set("street")} maxLength={60} />
          <FieldError errors={errors} name="street" />
        </Field>
        <div className="grid grid-cols-[7rem_1fr_5rem] gap-2">
          <Field label="PLZ" htmlFor="co-plz">
            <Input id="co-plz" value={v.postalCode} onChange={set("postalCode")} maxLength={10} />
            <FieldError errors={errors} name="postalCode" />
          </Field>
          <Field label="Ort" htmlFor="co-city">
            <Input id="co-city" value={v.city} onChange={set("city")} maxLength={62} />
            <FieldError errors={errors} name="city" />
          </Field>
          <Field label="Land" htmlFor="co-country">
            <Input id="co-country" value={v.country} onChange={set("country")} maxLength={3} />
            <FieldError errors={errors} name="country" />
          </Field>
        </div>
        <Field label="Steuernummer" htmlFor="co-stnr">
          <Input id="co-stnr" value={v.taxNumber} onChange={set("taxNumber")} maxLength={20} placeholder="z. B. 12/345/67890" />
          <FieldError errors={errors} name="taxNumber" />
        </Field>
        <Field label="USt-IdNr." htmlFor="co-ustid">
          <Input id="co-ustid" value={v.vatId} onChange={set("vatId")} maxLength={15} placeholder="z. B. DE123456789" />
          <FieldError errors={errors} name="vatId" />
        </Field>
      </fieldset>
      {msg && <Alert variant={msg.ok ? "success" : "danger"}>{msg.text}</Alert>}
      {canEdit && <Button type="submit" variant="outline" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Save />} Speichern</Button>}
    </form>
  );
}

// ─── Export ──────────────────────────────────────────────────

const qs = (v: { from: string; to: string; registerId: string }) => new URLSearchParams(v).toString();

export function DsfinvkExportForm({ registers, defaultFrom, defaultTo }: { registers: { id: string; code: string; name: string }[]; defaultFrom: string; defaultTo: string }) {
  const [v, setV] = React.useState({ from: defaultFrom, to: defaultTo, registerId: "" });
  const [preview, setPreview] = React.useState<ExportPreview | null>(null);
  const [errors, setErrors] = React.useState<Errors>({});
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    apiCall<ExportPreview>(`/api/v1/pos/exports/dsfinvk/preview?${qs(v)}`).then((r) => {
      if (cancelled) return;
      setErrors(r.ok ? {} : r.fieldErrors);
      setPreview(r.ok ? r.data : null);
    });
    return () => {
      cancelled = true;
    };
  }, [v]);

  async function download(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setDone(null);
    const r = await downloadFile(`/api/v1/pos/exports/dsfinvk?${qs(v)}`, { fallbackName: "DSFinV-K.zip" });
    setBusy(false);
    if (!r.ok) {
      setError(r.message);
      setErrors(r.fieldErrors);
      return;
    }
    setDone(r.data.fileName);
  }

  return (
    <form aria-label="DSFinV-K-Export" className="space-y-4" onSubmit={download}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Tagesabschlüsse von" htmlFor="ex-from">
          <Input id="ex-from" type="date" value={v.from} onChange={(e) => setV({ ...v, from: e.target.value })} />
          <FieldError errors={errors} name="from" />
        </Field>
        <Field label="bis" htmlFor="ex-to">
          <Input id="ex-to" type="date" value={v.to} onChange={(e) => setV({ ...v, to: e.target.value })} />
          <FieldError errors={errors} name="to" />
        </Field>
        <Field label="Kasse" htmlFor="ex-register">
          <NativeSelect id="ex-register" value={v.registerId} onChange={(e) => setV({ ...v, registerId: e.target.value })}>
            <option value="">alle Kassen</option>
            {registers.map((r) => <option key={r.id} value={r.id}>{r.code} · {r.name}</option>)}
          </NativeSelect>
        </Field>
      </div>
      {preview && (
        <p className="text-sm" aria-live="polite" data-testid="export-preview">
          {preview.shifts === 1 ? "1 Tagesabschluss" : `${preview.shifts} Tagesabschlüsse`} mit {preview.receipts === 1 ? "1 Bon" : `${preview.receipts} Bons`}
          {preview.registers.length > 0 && <> (Kassen {preview.registers.join(", ")})</>}
        </p>
      )}
      {preview && preview.simulationReceipts > 0 && (
        <Alert variant="warning" title="Trainingsbelege im Zeitraum">{preview.simulationReceipts} Bons wurden mit der TSE-Simulation signiert. Sie sind keine gültigen Belege; der Export eignet sich so nur zum Testen, nicht für das Finanzamt.</Alert>
      )}
      {preview && !preview.company.complete && <Alert variant="warning" title="Unternehmensdaten unvollständig">Für den Export werden Firmenname, Anschrift und Steuernummer oder USt-IdNr. gebraucht.</Alert>}
      {error && <Alert variant="danger">{error}</Alert>}
      {done && <Alert variant="success">{done} wurde heruntergeladen.</Alert>}
      <Button type="submit" variant="accent" disabled={busy || !preview || preview.shifts === 0 || !preview.company.complete}>
        {busy ? <Loader2 className="animate-spin" /> : <Download />} ZIP herunterladen
      </Button>
    </form>
  );
}
