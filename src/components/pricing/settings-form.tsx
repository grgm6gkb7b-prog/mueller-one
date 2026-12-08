"use client";
import { Download, Loader2, PlayCircle, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { Checkbox, Input, Label, NativeSelect } from "@/components/ui/input";
import { apiCall, downloadFile } from "@/lib/api-client";
import { ROUNDING_LABELS, type RoundingRule } from "@/modules/pricing/calc";

type Settings = {
  approvalThresholdPercent: string;
  approvalAlways: boolean;
  defaultTargetMarginPercent: string;
  defaultMinMarginPercent: string;
  roundingRule: RoundingRule;
  autoLabelJobs: boolean;
  defaultLabelTemplateId: string | null;
};

const show = (v: string) => v.replace(".", ",");

export function PricingSettingsForm({ initial, templates, canEdit }: { initial: Settings; templates: { id: string; name: string }[]; canEdit: boolean }) {
  const router = useRouter();
  const [s, setS] = React.useState({ ...initial, approvalThresholdPercent: show(initial.approvalThresholdPercent), defaultTargetMarginPercent: show(initial.defaultTargetMarginPercent), defaultMinMarginPercent: show(initial.defaultMinMarginPercent), defaultLabelTemplateId: initial.defaultLabelTemplateId ?? "" });
  const [errors, setErrors] = React.useState<Record<string, string[]>>({});
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [pending, setPending] = React.useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setErrors({});
    setMsg(null);
    const r = await apiCall("/api/v1/pricing/settings", { method: "PUT", body: s });
    setPending(false);
    if (r.ok) {
      setMsg({ ok: true, text: "Die Preisregeln wurden gespeichert." });
      router.refresh();
    } else {
      setErrors(r.fieldErrors);
      setMsg({ ok: false, text: r.message });
    }
  }

  const fe = (k: string) => errors[k] && <p className="text-xs text-danger">{errors[k].join(" ")}</p>;
  const num = (k: "approvalThresholdPercent" | "defaultTargetMarginPercent" | "defaultMinMarginPercent", label: string, hint: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={`ps-${k}`}>{label}</Label>
      <Input id={`ps-${k}`} inputMode="decimal" value={s[k]} disabled={!canEdit} onChange={(e) => setS({ ...s, [k]: e.target.value })} aria-invalid={errors[k] ? true : undefined} />
      {errors[k] ? fe(k) : <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );

  return (
    <form onSubmit={save} noValidate className="space-y-4">
      {msg && <Alert variant={msg.ok ? "success" : "danger"}>{msg.text}</Alert>}
      <div className="grid gap-4 sm:grid-cols-3">
        {num("approvalThresholdPercent", "Freigabeschwelle %", "Preisänderungen ab dieser Abweichung brauchen eine zweite Person.")}
        {num("defaultTargetMarginPercent", "Standard-Zielspanne %", "Handelsspanne vom Netto-VK für Preisvorschläge.")}
        {num("defaultMinMarginPercent", "Standard-Mindestspanne %", "Darunter liegt die Preisuntergrenze.")}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="ps-rounding">Preisrundung für Vorschläge</Label>
          <NativeSelect id="ps-rounding" value={s.roundingRule} disabled={!canEdit} onChange={(e) => setS({ ...s, roundingRule: e.target.value as RoundingRule })}>
            {Object.entries(ROUNDING_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ps-template">Vorlage für automatische Druckaufträge</Label>
          <NativeSelect id="ps-template" value={s.defaultLabelTemplateId} disabled={!canEdit} onChange={(e) => setS({ ...s, defaultLabelTemplateId: e.target.value })}>
            <option value="">Erste aktive Vorlage</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </NativeSelect>
          {fe("defaultLabelTemplateId")}
        </div>
      </div>
      <div className="space-y-2 text-sm">
        <label className="flex items-center gap-2">
          <Checkbox checked={s.approvalAlways} disabled={!canEdit} onChange={(e) => setS({ ...s, approvalAlways: e.target.checked })} /> Jede Preisänderung benötigt eine Freigabe
        </label>
        <label className="flex items-center gap-2">
          <Checkbox checked={s.autoLabelJobs} disabled={!canEdit} onChange={(e) => setS({ ...s, autoLabelJobs: e.target.checked })} /> Bei Preisänderungen automatisch Druckaufträge für Preisschilder anlegen
        </label>
      </div>
      {canEdit && (
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : <Save />} Speichern
        </Button>
      )}
    </form>
  );
}

export function PosExportActions({ pending, canExport }: { pending: number; canExport: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<"export" | "run" | null>(null);
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);

  async function exportCsv() {
    setBusy("export");
    setMsg(null);
    const r = await downloadFile("/api/v1/pricing/pos-export", { method: "POST", fallbackName: "kassenpreise.csv" });
    setBusy(null);
    if (r.ok) {
      setMsg({ ok: true, text: `${r.data.headers.get("X-Export-Count") ?? ""} Preisänderung(en) exportiert: ${r.data.fileName}` });
      router.refresh();
    } else setMsg({ ok: false, text: r.message });
  }
  async function run() {
    setBusy("run");
    setMsg(null);
    const r = await apiCall<{ activated: number; ended: number }>("/api/v1/pricing/scheduler", { method: "POST" });
    setBusy(null);
    if (r.ok) {
      setMsg({ ok: true, text: `${r.data.activated} Preis(e) wirksam geworden, ${r.data.ended} befristete Preis(e) beendet.` });
      router.refresh();
    } else setMsg({ ok: false, text: r.message });
  }

  if (!canExport) return null;
  return (
    <div className="space-y-2">
      {msg && <Alert variant={msg.ok ? "success" : "danger"}>{msg.text}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button onClick={exportCsv} disabled={busy !== null || pending === 0}>
          {busy === "export" ? <Loader2 className="animate-spin" /> : <Download />} Kassenpreisdatei erzeugen ({pending})
        </Button>
        <Button variant="outline" onClick={run} disabled={busy !== null}>
          {busy === "run" ? <Loader2 className="animate-spin" /> : <PlayCircle />} Fällige Preiswechsel jetzt verarbeiten
        </Button>
      </div>
    </div>
  );
}
