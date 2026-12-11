"use client";
import { CheckCheck, Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Field, FieldError } from "@/components/inventory/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";

/** Berechnete Klassen in den Artikelstamm übernehmen (alle geänderten oder die angezeigten) */
export function ApplyClassesDialog({ changed, productIds }: { changed: number; productIds: string[] | null }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);
  const n = productIds ? productIds.length : changed;
  return (
    <span className="inline-flex flex-col gap-1">
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button variant="accent" disabled={n === 0}><CheckCheck /> {n} Klassen übernehmen</Button>
        </DialogTrigger>
        <DialogContent title="ABC/XYZ-Klassen übernehmen" description={`Die berechneten Klassen werden bei ${n} Artikeln in den Artikelstamm geschrieben. Jede Änderung steht in der Artikelhistorie, die Übernahme wird protokolliert. Eine offene XYZ-Klasse (zu kurze Historie) lässt den bisherigen Wert stehen.`}>
          <div className="space-y-3 px-5 pb-5">
            {error && <Alert variant="danger">{error}</Alert>}
            <Button
              variant="accent"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                const r = await apiCall<{ changed: number }>("/api/v1/assortment/apply", { body: { productIds: productIds ?? [] } });
                setBusy(false);
                if (!r.ok) return setError(r.message);
                setOpen(false);
                setDone(`${r.data.changed} Artikel aktualisiert.`);
                router.refresh();
              }}
            >
              {busy && <Loader2 className="animate-spin" />} Jetzt übernehmen
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {done && <Alert variant="success">{done}</Alert>}
    </span>
  );
}

type Settings = { periodCount: number; aSharePercent: string; bSharePercent: string; xMaxCv: string; yMaxCv: string; slowMoverDays: number };
const de = (v: string) => String(Number(v)).replace(".", ",");

export function AssortmentSettingsForm({ initial, canEdit }: { initial: Settings; canEdit: boolean }) {
  const router = useRouter();
  const [v, setV] = React.useState({ periodCount: String(initial.periodCount), aSharePercent: de(initial.aSharePercent), bSharePercent: de(initial.bSharePercent), xMaxCv: de(initial.xMaxCv), yMaxCv: de(initial.yMaxCv), slowMoverDays: String(initial.slowMoverDays) });
  const [errors, setErrors] = React.useState<Record<string, string[]>>({});
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const field = (k: keyof typeof v, label: string, hint: string, inputMode: "decimal" | "numeric" = "decimal") => (
    <Field label={label} htmlFor={`as-${k}`} hint={hint}>
      <Input id={`as-${k}`} inputMode={inputMode} value={v[k]} disabled={!canEdit} onChange={(e) => setV({ ...v, [k]: e.target.value })} aria-invalid={errors[k] ? true : undefined} />
      <FieldError errors={errors} name={k} />
    </Field>
  );
  return (
    <form
      noValidate
      aria-label="Vorgaben der Sortimentsanalyse"
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setErrors({});
        setMsg(null);
        const r = await apiCall("/api/v1/assortment/settings", { method: "PUT", body: v });
        setBusy(false);
        if (r.ok) {
          setMsg({ ok: true, text: "Die Vorgaben wurden gespeichert. Die Analyse rechnet ab sofort damit." });
          router.refresh();
        } else {
          setErrors(r.fieldErrors);
          setMsg({ ok: false, text: r.message });
        }
      }}
    >
      {msg && <Alert variant={msg.ok ? "success" : "danger"}>{msg.text}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        {field("periodCount", "Zeitraum (Perioden zu 30 Tagen)", "3 bis 36; Standard 12 = rund ein Jahr", "numeric")}
        {field("slowMoverDays", "Langsamdreher ab (Tage ohne Verkauf)", "7 bis 730; Standard 90", "numeric")}
        {field("aSharePercent", "A-Artikel bis kumuliert (% Umsatz)", "Standard 80")}
        {field("bSharePercent", "B-Artikel bis kumuliert (% Umsatz)", "Standard 95, Rest ist C")}
        {field("xMaxCv", "X bis Variationskoeffizient", "Standard 0,5 (gleichmäßiger Absatz)")}
        {field("yMaxCv", "Y bis Variationskoeffizient", "Standard 1,0, darüber Z")}
      </div>
      {canEdit && <Button type="submit" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Save />} Speichern</Button>}
    </form>
  );
}
