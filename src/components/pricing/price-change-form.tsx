"use client";
import { Calculator, Loader2, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/feedback";
import { Input, Label, NativeSelect, Textarea } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";
import { isValidDecimal, netFromMargin, netFromMarkup, netToGross, roundGross, type RoundingRule } from "@/modules/pricing/calc";
import { evaluatePrice, fmtMoney, fmtPercent, type Evaluation } from "@/modules/pricing/evaluate";
import { cn } from "@/lib/utils";

export type ListOption = { id: string; name: string; scope: "CENTRAL" | "STORE"; regularGross: string | null };

type Props = {
  productId: string;
  lists: ListOption[];
  taxRatePercent: string | null;
  landedCost: string | null;
  targetMarginPercent: string;
  minMarginPercent: string;
  minPriceGross: string | null;
  approvalThresholdPercent: string;
  approvalAlways: boolean;
  roundingRule: RoundingRule;
  suggestedGross: string | null;
};

const toDec = (v: string) => v.trim().replace(",", ".");
const show = (v: string | null) => (v ? v.replace(".", ",") : "");

/** Berlin-Ortszeit für datetime-local → ISO mit Offset */
function localToIso(v: string): string | null {
  if (!v) return null;
  const d = new Date(v); // Browser-Zeitzone
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function PriceChangeForm(props: Props) {
  const router = useRouter();
  const [listId, setListId] = React.useState(props.lists[0]?.id ?? "");
  const [type, setType] = React.useState<"REGULAR" | "PROMOTION">("REGULAR");
  const [gross, setGross] = React.useState(show(props.suggestedGross));
  const [mode, setMode] = React.useState<"now" | "later">("now");
  const [validFrom, setValidFrom] = React.useState("");
  const [validTo, setValidTo] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [margin, setMargin] = React.useState(props.targetMarginPercent.replace(".", ","));
  const [markup, setMarkup] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string[]>>({});
  const [message, setMessage] = React.useState<{ variant: "success" | "warning" | "danger"; title: string; text: string } | null>(null);

  const list = props.lists.find((l) => l.id === listId);
  const grossDec = toDec(gross);
  const evaluation: Evaluation | null =
    props.taxRatePercent && isValidDecimal(grossDec) && Number(grossDec) > 0
      ? evaluatePrice({
          grossPrice: grossDec,
          taxRatePercent: props.taxRatePercent,
          landedCost: props.landedCost,
          previousGrossPrice: type === "PROMOTION" ? null : list?.regularGross ?? null,
          targetMarginPercent: props.targetMarginPercent,
          minMarginPercent: props.minMarginPercent,
          minPriceGross: props.minPriceGross,
          approvalThresholdPercent: props.approvalThresholdPercent,
          approvalAlways: props.approvalAlways,
        })
      : null;

  function fromMargin() {
    const m = toDec(margin);
    if (!props.landedCost || !props.taxRatePercent || !isValidDecimal(m) || Number(m) >= 100) return;
    setGross(show(roundGross(netToGross(netFromMargin(props.landedCost, m), props.taxRatePercent), props.roundingRule)));
  }
  function fromMarkup() {
    const a = toDec(markup);
    if (!props.landedCost || !props.taxRatePercent || !isValidDecimal(a)) return;
    setGross(show(roundGross(netToGross(netFromMarkup(props.landedCost, a), props.taxRatePercent), props.roundingRule)));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setErrors({});
    setMessage(null);
    const r = await apiCall<{ status: string; effectiveFrom: string | null; labelsQueued: number }>(`/api/v1/pricing/products/${props.productId}/prices`, {
      body: { priceListId: listId, type, grossPrice: gross, validFrom: mode === "later" ? localToIso(validFrom) : null, validTo: localToIso(validTo), reason },
    });
    setPending(false);
    if (r.ok) {
      const approved = r.data.status === "APPROVED";
      setMessage(
        approved
          ? { variant: "success", title: "Preis gespeichert", text: `Gültig ab ${new Date(r.data.effectiveFrom!).toLocaleString("de-DE")}.${r.data.labelsQueued ? ` ${r.data.labelsQueued} Etikett(en) in die Druckwarteschlange gestellt.` : ""}` }
          : { variant: "warning", title: "Freigabe beantragt", text: "Der Preis wird erst nach Freigabe durch eine zweite Person gültig (Vier-Augen-Prinzip)." },
      );
      setReason("");
      router.refresh();
    } else {
      setErrors(r.fieldErrors);
      setMessage({ variant: "danger", title: r.title, text: r.message });
    }
  }

  const err = (k: string) => errors[k] && <p id={`pc-${k}-error`} className="text-xs text-danger">{errors[k].join(" ")}</p>;

  if (!props.taxRatePercent) {
    return <Alert variant="warning" title="Kein Steuerschlüssel">Dem Artikel ist kein Steuerschlüssel zugeordnet. Bitte zuerst im Artikelstamm pflegen.</Alert>;
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Preis ändern</CardTitle>
        <CardDescription>Der Kalkulator rechnet live mit. Bei negativer Marge, fehlendem EK, Unterschreiten der Preisuntergrenze oder großen Änderungen ist eine Freigabe nötig.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} noValidate className="space-y-4">
          {message && <Alert variant={message.variant} title={message.title}>{message.text}</Alert>}
          {errors._form && <Alert variant="danger">{errors._form.join(" ")}</Alert>}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="pc-list">Preisliste</Label>
              <NativeSelect id="pc-list" value={listId} onChange={(e) => setListId(e.target.value)}>
                {props.lists.map((l) => (
                  <option key={l.id} value={l.id}>{l.name}</option>
                ))}
              </NativeSelect>
              {err("priceListId")}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pc-type">Preisart</Label>
              <NativeSelect id="pc-type" value={type} onChange={(e) => setType(e.target.value as "REGULAR" | "PROMOTION")}>
                <option value="REGULAR">Normalpreis</option>
                <option value="PROMOTION">Aktionspreis (befristet)</option>
              </NativeSelect>
            </div>
          </div>

          <div className="rounded-md border bg-muted/40 p-3">
            <p className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              <Calculator className="size-3.5" aria-hidden /> Aus Einstand berechnen {props.landedCost ? `(${fmtMoney(props.landedCost)})` : "– kein EK hinterlegt"}
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="flex items-end gap-2">
                <div className="flex-1 space-y-1">
                  <Label htmlFor="pc-margin" className="text-xs">Handelsspanne %</Label>
                  <Input id="pc-margin" inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} disabled={!props.landedCost} />
                </div>
                <Button type="button" variant="outline" size="sm" className="h-9" onClick={fromMargin} disabled={!props.landedCost}>Übernehmen</Button>
              </div>
              <div className="flex items-end gap-2">
                <div className="flex-1 space-y-1">
                  <Label htmlFor="pc-markup" className="text-xs">Kalkulationsaufschlag %</Label>
                  <Input id="pc-markup" inputMode="decimal" value={markup} onChange={(e) => setMarkup(e.target.value)} disabled={!props.landedCost} />
                </div>
                <Button type="button" variant="outline" size="sm" className="h-9" onClick={fromMarkup} disabled={!props.landedCost}>Übernehmen</Button>
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="pc-gross">Verkaufspreis brutto (EUR) <span className="text-danger" aria-hidden>*</span></Label>
              <Input id="pc-gross" inputMode="decimal" className="text-lg font-semibold tabular-nums" value={gross} onChange={(e) => setGross(e.target.value)} aria-invalid={errors.grossPrice ? true : undefined} aria-describedby={errors.grossPrice ? "pc-grossPrice-error" : undefined} />
              {err("grossPrice")}
              {list?.regularGross && <p className="text-xs text-muted-foreground">Aktueller Normalpreis: {fmtMoney(list.regularGross)}</p>}
            </div>
            <div className="space-y-1.5">
              <span className="text-sm font-medium">Gültig ab</span>
              <div className="flex gap-3 text-sm">
                <label className="flex items-center gap-1.5"><input type="radio" name="pc-mode" checked={mode === "now"} onChange={() => setMode("now")} /> sofort</label>
                <label className="flex items-center gap-1.5"><input type="radio" name="pc-mode" checked={mode === "later"} onChange={() => setMode("later")} /> Zeitpunkt</label>
              </div>
              {mode === "later" && <Input type="datetime-local" aria-label="Gültig ab" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} aria-invalid={errors.validFrom ? true : undefined} />}
              {err("validFrom")}
            </div>
          </div>
          {(type === "PROMOTION" || list?.scope === "STORE") && (
            <div className="space-y-1.5">
              <Label htmlFor="pc-to">Gültig bis (ausschließlich){type === "PROMOTION" && <span className="text-danger" aria-hidden> *</span>}</Label>
              <Input id="pc-to" type="datetime-local" value={validTo} onChange={(e) => setValidTo(e.target.value)} aria-invalid={errors.validTo ? true : undefined} />
              {err("validTo")}
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="pc-reason">Begründung</Label>
            <Textarea id="pc-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="z. B. EK-Erhöhung Lieferant, Wettbewerbspreis, Abverkauf" />
          </div>

          {evaluation && (
            <div className="rounded-md border p-3 text-sm" aria-live="polite">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
                <div><dt className="text-xs text-muted-foreground">Netto-VK</dt><dd className="tabular-nums">{fmtMoney(evaluation.netPrice)}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Rohertrag</dt><dd className="tabular-nums">{fmtMoney(evaluation.grossProfit)}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Handelsspanne</dt><dd className={cn("tabular-nums", evaluation.marginPercent && Number(evaluation.marginPercent) < 0 && "text-danger font-medium")}>{fmtPercent(evaluation.marginPercent)}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Aufschlag</dt><dd className="tabular-nums">{fmtPercent(evaluation.markupPercent)}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Preisuntergrenze</dt><dd className="tabular-nums">{fmtMoney(evaluation.floorGross)}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Änderung</dt><dd className="tabular-nums">{fmtPercent(evaluation.changePercent)}</dd></div>
              </dl>
              {evaluation.issues.length > 0 && (
                <ul className="mt-3 space-y-1">
                  {evaluation.issues.map((i) => (
                    <li key={i.code} className={cn("text-sm", i.severity === "error" ? "text-danger" : i.severity === "warning" ? "text-warning" : "text-muted-foreground")}>
                      {i.severity === "error" ? "Fehler: " : i.severity === "warning" ? "Warnung: " : "Hinweis: "}
                      {i.message}
                    </li>
                  ))}
                </ul>
              )}
              <p className={cn("mt-3 font-medium", evaluation.requiresApproval ? "text-warning" : "text-success")}>
                {evaluation.requiresApproval ? "Freigabe durch eine zweite Person erforderlich." : "Keine Freigabe nötig – der Preis wird direkt eingeplant."}
              </p>
            </div>
          )}

          <Button type="submit" disabled={pending}>
            {pending ? <Loader2 className="animate-spin" /> : <Send />}
            {evaluation?.requiresApproval ? "Freigabe beantragen" : "Preis speichern"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

