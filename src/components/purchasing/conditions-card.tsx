import { ConditionCreateDialog, ConditionEndDialog } from "@/components/purchasing/condition-forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import type { SupplierConditions, TierView } from "@/modules/purchasing/conditions";

const eur = (v: string, digits = 2) => Number(v).toLocaleString("de-DE", { style: "currency", currency: "EUR", minimumFractionDigits: digits, maximumFractionDigits: Math.max(digits, 2) });
const qty = (v: string) => Number(v).toLocaleString("de-DE", { maximumFractionDigits: 3 });
const fmtDay = (d: string | null) => (d ? d.split("-").reverse().join(".") : null);
const pct = (v: string) => `${Number(v).toLocaleString("de-DE", { maximumFractionDigits: 2 })} %`;

const STATE: Record<TierView["state"], { label: string; variant: "success" | "accent" | "neutral" | "outline" }> = {
  ACTIVE: { label: "gültig", variant: "success" },
  FUTURE: { label: "künftig", variant: "accent" },
  EXPIRED: { label: "abgelaufen", variant: "neutral" },
  ENDED: { label: "beendet", variant: "outline" },
};

function validity(from: string | null, to: string | null) {
  if (!from && !to) return "unbefristet";
  if (from && to) return `${fmtDay(from)}–${fmtDay(to)}`;
  return from ? `ab ${fmtDay(from)}` : `bis ${fmtDay(to)}`;
}

function StateBadge({ state, endReason }: { state: TierView["state"]; endReason?: string | null }) {
  return <Badge variant={STATE[state].variant} title={endReason ?? undefined}>{STATE[state].label}</Badge>;
}

/** Einkaufskonditionen am Lieferanten: Staffelpreise, befristete EK, Bonusstaffel mit aktuellem Stand */
export function ConditionsCard({ c, canManage }: { c: SupplierConditions; canManage: boolean }) {
  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start gap-3">
        <div>
          <CardTitle>Konditionen</CardTitle>
          <CardDescription>Staffel- und Aktionspreise gelten beim Bestellen automatisch (günstigster gültiger Preis für Menge und Tag), sonst der Listen-EK. Konditionen werden beendet statt geändert.</CardDescription>
        </div>
        {canManage && (
          <div className="ml-auto flex gap-2">
            <ConditionCreateDialog supplierId={c.supplierId} kind="TIER_PRICE" products={c.products} />
            <ConditionCreateDialog supplierId={c.supplierId} kind="BONUS" products={c.products} />
          </div>
        )}
      </CardHeader>
      <CardContent className="space-y-5 p-0 pb-5">
        <section aria-labelledby="cond-tiers">
          <h3 id="cond-tiers" className="px-5 pb-2 text-sm font-medium">Staffel- und Aktionspreise</h3>
          {c.tiers.length === 0 ? (
            <p className="px-5 text-sm text-muted-foreground">Keine Staffelpreise hinterlegt; es gilt der Listen-EK aus dem Artikelstamm.</p>
          ) : (
            <Table scrollLabel="Staffel- und Aktionspreise">
              <THead><tr><TH>Artikel</TH><TH className="text-right">ab Menge</TH><TH className="text-right">Netto-EK</TH><TH className="text-right">Listen-EK</TH><TH>Gültigkeit</TH><TH>Status</TH>{canManage && <TH><span className="sr-only">Aktion</span></TH>}</tr></THead>
              <TBody>
                {c.tiers.map((t) => {
                  const saving = t.listNetPrice && Number(t.listNetPrice) > 0 ? (1 - Number(t.netPrice) / Number(t.listNetPrice)) * 100 : null;
                  return (
                    <TR key={t.id} className={t.state === "ENDED" || t.state === "EXPIRED" ? "text-muted-foreground" : undefined}>
                      <TD><span className="font-mono text-xs">{t.articleNumber}</span> {t.name}{t.note && <p className="text-xs text-muted-foreground">{t.note}</p>}</TD>
                      <TD className="whitespace-nowrap text-right tabular-nums">{Number(t.minQuantity) === 0 ? "jede" : `${qty(t.minQuantity)} ${t.unit}`}</TD>
                      <TD className="whitespace-nowrap text-right tabular-nums">{eur(t.netPrice, 2)}{saving !== null && Math.abs(saving) >= 0.05 && <span className="block text-xs text-muted-foreground">{saving > 0 ? "−" : "+"}{Math.abs(saving).toLocaleString("de-DE", { maximumFractionDigits: 1 })} % ggü. Liste</span>}</TD>
                      <TD className="whitespace-nowrap text-right tabular-nums text-muted-foreground">{t.listNetPrice ? eur(t.listNetPrice) : "–"}</TD>
                      <TD className="whitespace-nowrap">{validity(t.validFrom, t.validTo)}</TD>
                      <TD><StateBadge state={t.state} endReason={t.endReason} />{t.state === "ENDED" && <span className="block text-xs">{t.endReason}</span>}</TD>
                      {canManage && <TD className="text-right">{t.state !== "ENDED" && <ConditionEndDialog supplierId={c.supplierId} conditionId={t.id} label={`Staffelpreis ${t.articleNumber} ab ${qty(t.minQuantity)}`} />}</TD>}
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          )}
        </section>

        <section aria-labelledby="cond-bonus" className="space-y-3">
          <h3 id="cond-bonus" className="px-5 text-sm font-medium">Jahresbonus</h3>
          {c.bonusProgress.map((p) => {
            const top = p.next ? Number(p.next.thresholdAmount) : Number(p.tiers.at(-1)?.thresholdAmount ?? p.volume);
            const share = top > 0 ? Math.min(100, (Number(p.volume) / top) * 100) : 100;
            return (
              <div key={`${p.validFrom}-${p.validTo}`} className="mx-5 rounded-md border p-3 text-sm">
                <p className="font-medium">Bonuszeitraum {fmtDay(p.validFrom)}–{fmtDay(p.validTo)}</p>
                <p className="mt-1">
                  Bezugsvolumen bisher <span className="font-semibold tabular-nums">{eur(p.volume)}</span>
                  {p.reached ? <> · erreichte Stufe <span className="font-semibold">{pct(p.reached.percent)}</span> · Bonus bisher <span className="font-semibold tabular-nums">{eur(p.expectedBonus)}</span></> : <> · noch keine Stufe erreicht</>}
                </p>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted" role="meter" aria-label="Fortschritt zur nächsten Bonusstufe" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share)} aria-valuetext={`${Math.round(share)} %`}>
                  <div className="h-full rounded-full bg-accent" style={{ width: `${share}%` }} />
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {p.next ? `Noch ${eur(p.next.missing)} bis zur Stufe ${pct(p.next.percent)} (ab ${eur(p.next.thresholdAmount)}).` : "Höchste Stufe erreicht."}
                  {" "}{Math.round(Number(p.elapsed) * 100)} % des Zeitraums vergangen.
                </p>
              </div>
            );
          })}
          {c.bonuses.length === 0 ? (
            <p className="px-5 text-sm text-muted-foreground">Keine Bonusvereinbarung hinterlegt.</p>
          ) : (
            <Table scrollLabel="Bonusstufen">
              <THead><tr><TH>Zeitraum</TH><TH className="text-right">ab Bezugsvolumen</TH><TH className="text-right">Bonus</TH><TH>Status</TH>{canManage && <TH><span className="sr-only">Aktion</span></TH>}</tr></THead>
              <TBody>
                {c.bonuses.map((b) => (
                  <TR key={b.id} className={b.state === "ENDED" || b.state === "EXPIRED" ? "text-muted-foreground" : undefined}>
                    <TD className="whitespace-nowrap">{validity(b.validFrom, b.validTo)}{b.note && <p className="text-xs text-muted-foreground">{b.note}</p>}</TD>
                    <TD className="whitespace-nowrap text-right tabular-nums">{eur(b.thresholdAmount)}</TD>
                    <TD className="whitespace-nowrap text-right tabular-nums">{pct(b.percent)}</TD>
                    <TD><StateBadge state={b.state} endReason={b.endReason} />{b.state === "ENDED" && <span className="block text-xs">{b.endReason}</span>}</TD>
                    {canManage && <TD className="text-right">{b.state !== "ENDED" && <ConditionEndDialog supplierId={c.supplierId} conditionId={b.id} label={`Bonusstufe ab ${eur(b.thresholdAmount)}`} />}</TD>}
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </section>
      </CardContent>
    </Card>
  );
}
