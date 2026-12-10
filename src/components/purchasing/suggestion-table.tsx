"use client";
import { AlertTriangle, Loader2, ShoppingCart } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Field, type Option } from "@/components/inventory/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/feedback";
import { Checkbox, Input, NativeSelect } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { apiCall } from "@/lib/api-client";
import type { SuggestionGroup, SuggestionLine } from "@/modules/purchasing/suggestions";

const qty = (v: string | null, decimals = 3) => (v === null ? "–" : Number(v).toLocaleString("de-DE", { maximumFractionDigits: decimals }));
const euro = (v: string | null) => (v === null ? "–" : Number(v).toLocaleString("de-DE", { style: "currency", currency: "EUR" }));


/**
 * Bestellvorschlag zur Prüfung: Zeilen auswählen, Mengen anpassen, Lieferort wählen und daraus
 * je Lieferant einen Bestellentwurf erzeugen. Artikel ohne Lieferant können nicht übernommen werden.
 */
export function SuggestionTable({ groups, locations, defaultLocationId, canOrder }: { groups: SuggestionGroup[]; locations: Option[]; defaultLocationId: string | null; canOrder: boolean }) {
  const router = useRouter();
  const selectable = (l: SuggestionLine, g: SuggestionGroup) => g.supplier !== null && l.planned.length === 0;
  const [sel, setSel] = React.useState<Record<string, boolean>>(() => Object.fromEntries(groups.flatMap((g) => g.lines.filter((l) => selectable(l, g)).map((l) => [l.productId, true]))));
  const [qtys, setQtys] = React.useState<Record<string, string>>(() => Object.fromEntries(groups.flatMap((g) => g.lines.map((l) => [l.productId, qty(l.quantity, l.decimals).replace(/\./g, "")]))));
  const [location, setLocation] = React.useState(defaultLocationId ?? locations[0]?.id ?? "");
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string; links?: { id: string; number: string; supplierLabel: string }[] } | null>(null);

  const chosen = groups.flatMap((g) => g.lines.filter((l) => selectable(l, g) && sel[l.productId]).map((l) => ({ productId: l.productId, supplierId: g.supplier!.id, quantity: qtys[l.productId] })));

  async function accept() {
    setBusy(true);
    setMsg(null);
    const r = await apiCall<{ id: string; number: string; supplierLabel: string; lines: number }[]>("/api/v1/purchase-suggestions", { body: { lines: chosen, deliveryLocationId: location || null } });
    setBusy(false);
    if (!r.ok) {
      setMsg({ ok: false, text: r.message });
      return;
    }
    setMsg({ ok: true, text: `${r.data.length} Bestellentwurf/-entwürfe angelegt. Bitte prüfen und zur Freigabe senden.`, links: r.data });
    router.refresh();
  }

  return (
    <div className="space-y-5">
      {canOrder && (
        <Card>
          <CardContent className="flex flex-wrap items-end gap-4 pt-5">
            <Field label="Lieferort für alle Entwürfe" htmlFor="sg-loc">
              <NativeSelect id="sg-loc" value={location} onChange={(e) => setLocation(e.target.value)}>
                {locations.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
              </NativeSelect>
            </Field>
            <Button variant="accent" onClick={accept} disabled={busy || chosen.length === 0}>
              {busy ? <Loader2 className="animate-spin" /> : <ShoppingCart />} {chosen.length} Position(en) als Bestellentwurf übernehmen
            </Button>
            {msg && (
              <Alert variant={msg.ok ? "success" : "danger"} className="basis-full">
                {msg.text}
                {msg.links && (
                  <ul className="mt-1 list-inside list-disc">
                    {msg.links.map((o) => <li key={o.id}><Link className="underline" href={`/purchasing/${o.id}`}>{o.number}</Link> · {o.supplierLabel}</li>)}
                  </ul>
                )}
              </Alert>
            )}
          </CardContent>
        </Card>
      )}
      {groups.map((g) => {
        const key = g.supplier?.id ?? "none";
        const groupLines = g.lines.filter((l) => selectable(l, g));
        const all = groupLines.length > 0 && groupLines.every((l) => sel[l.productId]);
        const belowMin = g.supplier?.minOrderValue && Number(g.value) < Number(g.supplier.minOrderValue);
        return (
          <Card key={key}>
            <CardHeader>
              <CardTitle>{g.supplier ? <Link className="hover:underline" href={`/suppliers/${g.supplier.id}`}>{g.supplier.label}</Link> : "Ohne Lieferant"}</CardTitle>
              <CardDescription>
                {g.supplier ? (
                  <>
                    {g.lines.length} Artikel · Vorschlagswert netto {euro(g.value)}
                    {g.supplier.minOrderValue && <> · Mindestbestellwert {euro(g.supplier.minOrderValue)}</>}
                    {g.supplier.freeFreightFrom && <> · frachtfrei ab {euro(g.supplier.freeFreightFrom)}</>}
                    {belowMin && <Badge variant="warning" className="ml-1.5">unter Mindestbestellwert</Badge>}
                  </>
                ) : (
                  "Diese Artikel haben keinen aktiven Lieferanten. Bitte im Artikelstamm einen Lieferanten zuordnen."
                )}
              </CardDescription>
            </CardHeader>
            <Table>
              <THead>
                <tr>
                  {canOrder && (
                    <TH className="w-8">
                      {g.supplier && groupLines.length > 0 && (
                        <Checkbox aria-label={`Alle Artikel von ${g.supplier.label} auswählen`} checked={all} onChange={(e) => setSel({ ...sel, ...Object.fromEntries(groupLines.map((l) => [l.productId, e.target.checked])) })} />
                      )}
                    </TH>
                  )}
                  <TH>Artikel</TH>
                  <TH className="text-right">Frei</TH>
                  <TH className="text-right">Zulauf</TH>
                  <TH className="text-right">Meldebestand</TH>
                  <TH className="text-right">Ziel</TH>
                  <TH className="text-right">Absatz/Tag</TH>
                  <TH className="w-32 text-right">Bestellmenge</TH>
                  <TH className="text-right">Wert netto</TH>
                </tr>
              </THead>
              <TBody>
                {g.lines.map((l) => (
                  <TR key={l.productId}>
                    {canOrder && (
                      <TD>
                        {selectable(l, g) && <Checkbox aria-label={`${l.articleNumber} übernehmen`} checked={!!sel[l.productId]} onChange={(e) => setSel({ ...sel, [l.productId]: e.target.checked })} />}
                      </TD>
                    )}
                    <TD>
                      <Link className="hover:underline" href={`/inventory/${l.productId}`}><span className="font-mono text-xs">{l.articleNumber}</span> {l.name}</Link>
                      <div className="flex flex-wrap gap-1 pt-0.5 text-xs text-muted-foreground">
                        {l.urgent && <Badge variant="danger"><AlertTriangle className="size-3" /> dringend</Badge>}
                        {l.planned.map((p) => <Badge key={p.id} variant="accent"><Link href={`/purchasing/${p.id}`}>bereits in {p.number}</Link></Badge>)}
                        {l.leadTimeDays !== null && <span>Lieferzeit {l.leadTimeDays} Tg.</span>}
                        {l.packSize && <span>· VE {qty(l.packSize, l.decimals)} {l.unit}</span>}
                        {l.minOrderQuantity && <span>· Mindestmenge {qty(l.minOrderQuantity, l.decimals)} {l.unit}</span>}
                      </div>
                      <details className="text-xs text-muted-foreground">
                        <summary className="cursor-pointer">Rechenweg</summary>
                        <ul className="list-inside list-disc">{l.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
                      </details>
                    </TD>
                    <TD className="text-right tabular-nums">{qty(l.free, l.decimals)}</TD>
                    <TD className="text-right tabular-nums">{qty(l.incoming, l.decimals)}</TD>
                    <TD className="text-right tabular-nums">{qty(l.reorderPoint, l.decimals)}</TD>
                    <TD className="text-right tabular-nums">{qty(l.target, l.decimals)}</TD>
                    <TD className="text-right tabular-nums">{qty(l.dailyDemand, 2)}</TD>
                    <TD className="text-right">
                      {canOrder && selectable(l, g) ? (
                        <div className="flex items-center justify-end gap-1">
                          <Input aria-label={`Bestellmenge ${l.articleNumber}`} className="h-8 w-20 text-right" inputMode="decimal" value={qtys[l.productId]} onChange={(e) => setQtys({ ...qtys, [l.productId]: e.target.value })} />
                          <span className="text-xs text-muted-foreground">{l.unit}</span>
                        </div>
                      ) : (
                        <span className="tabular-nums">{qty(l.quantity, l.decimals)} {l.unit}</span>
                      )}
                    </TD>
                    <TD className="text-right tabular-nums">{euro(l.value)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </Card>
        );
      })}
    </div>
  );
}
