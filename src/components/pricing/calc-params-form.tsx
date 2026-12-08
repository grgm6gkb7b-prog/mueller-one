"use client";
import { Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";
import { BASE_PRICE_UNIT_LABELS } from "@/modules/pricing/calc";

type Condition = { supplierId: string; supplierLabel: string; discountPercent: string | null; freightCostAmount: string | null; freightCostPercent: string | null; backendDiscountPercent: string | null };

type Props = {
  productId: string;
  version: number;
  params: { targetMarginPercent: string | null; minMarginPercent: string | null; minPriceGross: string | null; contentQuantity: string | null; contentUnit: string | null };
  defaults: { targetMarginPercent: string; minMarginPercent: string };
  conditions: Condition[];
};

const show = (v: string | null) => (v ? v.replace(".", ",") : "");

/** Kalkulationsparameter (Zielspanne, Preisuntergrenze, Grundpreis) und Einkaufskonditionen bearbeiten */
export function CalcParamsForm(props: Props) {
  const router = useRouter();
  const [p, setP] = React.useState({
    targetMarginPercent: show(props.params.targetMarginPercent),
    minMarginPercent: show(props.params.minMarginPercent),
    minPriceGross: show(props.params.minPriceGross),
    contentQuantity: show(props.params.contentQuantity),
    contentUnit: props.params.contentUnit ?? "",
  });
  const [conds, setConds] = React.useState(
    props.conditions.map((c) => ({ ...c, discountPercent: show(c.discountPercent), freightCostAmount: show(c.freightCostAmount), freightCostPercent: show(c.freightCostPercent), backendDiscountPercent: show(c.backendDiscountPercent) })),
  );
  const [pending, setPending] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string[]>>({});
  const [msg, setMsg] = React.useState<{ ok: boolean; title: string; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setErrors({});
    setMsg(null);
    const r = await apiCall(`/api/v1/pricing/products/${props.productId}`, {
      method: "PUT",
      body: { ...p, version: props.version, conditions: conds.map(({ supplierLabel: _l, ...c }) => c) },
    });
    setPending(false);
    if (r.ok) {
      setMsg({ ok: true, title: "Gespeichert", text: "Kalkulation und Konditionen wurden aktualisiert." });
      router.refresh();
    } else {
      setErrors(r.fieldErrors);
      setMsg({ ok: false, title: r.title, text: r.message });
    }
  }

  const fe = (k: string) => errors[k] && <p className="text-xs text-danger">{errors[k].join(" ")}</p>;
  const field = (k: keyof typeof p, label: string, hint?: string) => (
    <div className="space-y-1">
      <Label htmlFor={`cp-${k}`} className="text-xs">{label}</Label>
      <Input id={`cp-${k}`} inputMode="decimal" value={p[k]} placeholder={hint} onChange={(e) => setP({ ...p, [k]: e.target.value })} aria-invalid={errors[k] ? true : undefined} />
      {fe(k)}
    </div>
  );

  return (
    <form onSubmit={save} noValidate className="space-y-4">
      {msg && <Alert variant={msg.ok ? "success" : "danger"} title={msg.title}>{msg.text}</Alert>}
      <div className="grid gap-3 sm:grid-cols-3">
        {field("targetMarginPercent", "Zielspanne %", `Standard ${props.defaults.targetMarginPercent.replace(".", ",")}`)}
        {field("minMarginPercent", "Mindestspanne %", `Standard ${props.defaults.minMarginPercent.replace(".", ",")}`)}
        {field("minPriceGross", "Preisuntergrenze brutto (manuell)", "aus Mindestspanne")}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {field("contentQuantity", "Füllmenge je Verkaufseinheit", "z. B. 25")}
        <div className="space-y-1">
          <Label htmlFor="cp-contentUnit" className="text-xs">Grundpreis je</Label>
          <NativeSelect id="cp-contentUnit" value={p.contentUnit} onChange={(e) => setP({ ...p, contentUnit: e.target.value })}>
            <option value="">kein Grundpreis</option>
            {Object.entries(BASE_PRICE_UNIT_LABELS).map(([k, v]) => (
              <option key={k} value={k}>1 {v}</option>
            ))}
          </NativeSelect>
          {fe("contentUnit")}
        </div>
      </div>
      {conds.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Einkaufskonditionen je Lieferant</legend>
          {conds.map((c, i) => (
            <div key={c.supplierId} className="rounded-md border p-3">
              <p className="mb-2 text-sm font-medium">{c.supplierLabel}</p>
              <div className="grid gap-2 sm:grid-cols-4">
                {(
                  [
                    ["discountPercent", "Sofortrabatt %"],
                    ["freightCostAmount", "Bezugskosten € je Einheit"],
                    ["freightCostPercent", "Bezugskosten %"],
                    ["backendDiscountPercent", "Nachgelagerte Konditionen %"],
                  ] as const
                ).map(([k, label]) => (
                  <div key={k} className="space-y-1">
                    <Label htmlFor={`cp-${i}-${k}`} className="text-xs">{label}</Label>
                    <Input
                      id={`cp-${i}-${k}`}
                      inputMode="decimal"
                      value={c[k]}
                      onChange={(e) => setConds(conds.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))}
                      aria-invalid={errors[`conditions.${i}.${k}`] ? true : undefined}
                    />
                    {fe(`conditions.${i}.${k}`)}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </fieldset>
      )}
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? <Loader2 className="animate-spin" /> : <Save />} Kalkulation speichern
      </Button>
    </form>
  );
}
