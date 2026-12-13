"use client";
import { Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Field, FieldError } from "@/components/inventory/shared";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";

type Initial = { approvalThreshold: string; demandWindowDays: number; invoicePriceTolerancePercent: string; invoicePriceToleranceAmount: string };

export function PurchasingSettingsForm({ initial, canEdit }: { initial: Initial; canEdit: boolean }) {
  const router = useRouter();
  const [v, setV] = React.useState({
    approvalThreshold: initial.approvalThreshold.replace(".", ","),
    demandWindowDays: String(initial.demandWindowDays),
    invoicePriceTolerancePercent: initial.invoicePriceTolerancePercent.replace(".", ","),
    invoicePriceToleranceAmount: initial.invoicePriceToleranceAmount.replace(".", ","),
  });
  const [errors, setErrors] = React.useState<Record<string, string[]>>({});
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setMsg(null);
    const r = await apiCall("/api/v1/purchasing/settings", { method: "PUT", body: v });
    setBusy(false);
    if (r.ok) {
      setMsg({ ok: true, text: "Die Einkaufsregeln wurden gespeichert." });
      router.refresh();
    } else {
      setErrors(r.fieldErrors);
      setMsg({ ok: false, text: r.message });
    }
  }
  return (
    <form onSubmit={save} noValidate className="space-y-4" aria-label="Einkaufsregeln">
      {msg && <Alert variant={msg.ok ? "success" : "danger"}>{msg.text}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Freigabe ab Bestellwert (€ netto)" htmlFor="pu-threshold" hint="Bestellungen ab diesem Wert braucht eine zweite Person mit Freigaberecht. 0 = jede Bestellung.">
          <Input id="pu-threshold" inputMode="decimal" value={v.approvalThreshold} disabled={!canEdit} onChange={(e) => setV({ ...v, approvalThreshold: e.target.value })} aria-invalid={errors.approvalThreshold ? true : undefined} />
          <FieldError errors={errors} name="approvalThreshold" />
        </Field>
        <Field label="Absatzzeitraum für den Bestellvorschlag (Tage)" htmlFor="pu-window" hint="Aus den Verkäufen dieses Zeitraums wird der Tagesbedarf berechnet (7–730).">
          <Input id="pu-window" inputMode="numeric" value={v.demandWindowDays} disabled={!canEdit} onChange={(e) => setV({ ...v, demandWindowDays: e.target.value })} aria-invalid={errors.demandWindowDays ? true : undefined} />
          <FieldError errors={errors} name="demandWindowDays" />
        </Field>
        <Field label="Rechnungsprüfung: Preistoleranz (%)" htmlFor="pu-tol-pct" hint="Ein Rechnungspreis bis zu diesem Prozentsatz über dem Bestellpreis gilt als ausgeglichen …">
          <Input id="pu-tol-pct" inputMode="decimal" value={v.invoicePriceTolerancePercent} disabled={!canEdit} onChange={(e) => setV({ ...v, invoicePriceTolerancePercent: e.target.value })} aria-invalid={errors.invoicePriceTolerancePercent ? true : undefined} />
          <FieldError errors={errors} name="invoicePriceTolerancePercent" />
        </Field>
        <Field label="Rechnungsprüfung: höchstens Mehrbetrag je Position (€ netto)" htmlFor="pu-tol-amt" hint="… wenn der Mehrbetrag der Position zugleich höchstens diesen Betrag erreicht.">
          <Input id="pu-tol-amt" inputMode="decimal" value={v.invoicePriceToleranceAmount} disabled={!canEdit} onChange={(e) => setV({ ...v, invoicePriceToleranceAmount: e.target.value })} aria-invalid={errors.invoicePriceToleranceAmount ? true : undefined} />
          <FieldError errors={errors} name="invoicePriceToleranceAmount" />
        </Field>
      </div>
      {canEdit && <Button type="submit" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Save />} Speichern</Button>}
    </form>
  );
}
