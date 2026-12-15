"use client";
import { Banknote, CheckCircle2, ClipboardList, CreditCard, FileText, Loader2, Minus, Plus, Printer, ScanBarcode, Trash2, Undo2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Field, FieldError } from "@/components/inventory/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Input, NativeSelect } from "@/components/ui/input";
import { apiCall } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { ReceiptView } from "@/modules/pos/service";

type Errors = Record<string, string[]>;
const euro = (v: string | number) => Number(v).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
const qty = (v: string) => Number(v).toLocaleString("de-DE", { maximumFractionDigits: 3 });
const toNum = (v: string) => Number(v.trim().replace(/\s|€/g, "").replace(",", "."));

function useSubmit() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [errors, setErrors] = React.useState<Errors>({});
  const [error, setError] = React.useState<string | null>(null);
  async function run<T>(url: string, init: { method?: string; body?: unknown }, onOk?: (data: T) => void) {
    setBusy(true);
    setErrors({});
    setError(null);
    const r = await apiCall<T>(url, init);
    setBusy(false);
    if (!r.ok) {
      setErrors(r.fieldErrors);
      setError(r.message);
      return false;
    }
    if (onOk) onOk(r.data);
    else router.refresh();
    return true;
  }
  return { busy, errors, error, setError, run, router };
}

// ─── Kasse öffnen ────────────────────────────────────────────

export function OpenShiftForm({ registerId, code }: { registerId: string; code: string }) {
  const { busy, errors, error, run } = useSubmit();
  const [openingFloat, setFloat] = React.useState("150,00");
  return (
    <form aria-label="Kasse öffnen" className="max-w-sm space-y-3" onSubmit={(e) => { e.preventDefault(); run(`/api/v1/pos/registers/${registerId}/shifts`, { body: { openingFloat } }); }}>
      <Field label="Wechselgeld in der Kasse (€)" htmlFor="pos-float" hint="Gezählter Anfangsbestand. Er geht in den Soll-Bestand des Tagesabschlusses ein.">
        <Input id="pos-float" inputMode="decimal" value={openingFloat} onChange={(e) => setFloat(e.target.value)} autoFocus />
        <FieldError errors={errors} name="openingFloat" />
      </Field>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" size="lg" variant="accent" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Banknote />} Kasse {code} öffnen</Button>
    </form>
  );
}

// ─── Kassieren ───────────────────────────────────────────────

type Mode = "code" | "orderNumber" | "returnNumber";
const MODES: { key: Mode; label: string; placeholder: string }[] = [
  { key: "code", label: "Artikel", placeholder: "Barcode scannen oder Artikelnummer, z. B. 3*4006381333931" },
  { key: "orderNumber", label: "Kundenauftrag", placeholder: "Auftragsnummer, z. B. KA-2026-00001" },
  { key: "returnNumber", label: "Retoure", placeholder: "Retourennummer, z. B. KR-2026-00001" },
];

export function PosTerminal({ registerId, initialReceipt, canSell }: { registerId: string; initialReceipt: ReceiptView | null; canSell: boolean }) {
  const { busy, error, setError, run, router } = useSubmit();
  const [receipt, setReceipt] = React.useState<ReceiptView | null>(initialReceipt);
  const [done, setDone] = React.useState<ReceiptView | null>(null);
  const [mode, setMode] = React.useState<Mode>("code");
  const [input, setInput] = React.useState("");
  const [warning, setWarning] = React.useState<string | null>(null);
  const scanRef = React.useRef<HTMLInputElement>(null);
  const focusScan = () => setTimeout(() => scanRef.current?.focus(), 0);

  // Nach router.refresh() den Bon vom Server übernehmen
  const [prevInitial, setPrevInitial] = React.useState(initialReceipt);
  if (initialReceipt !== prevInitial) {
    setPrevInitial(initialReceipt);
    setReceipt(initialReceipt);
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const raw = input.trim();
    if (!raw) return;
    let body: Record<string, string> = { [mode]: raw };
    if (mode === "code") {
      // Menge vor dem Code: "3*4006381333931"
      const m = /^(\d+(?:[.,]\d+)?)\s*[*x×]\s*(.+)$/i.exec(raw);
      body = m ? { code: m[2].trim(), quantity: m[1] } : { code: raw };
    }
    setDone(null);
    const ok = await run<ReceiptView>(`/api/v1/pos/registers/${registerId}/lines`, { body }, (r) => setReceipt(r));
    if (ok) {
      setInput("");
      setMode("code");
    }
    focusScan();
  }

  async function changeLine(lineId: string, quantity: string, discountPercent: string) {
    if (!receipt) return;
    await run<ReceiptView>(`/api/v1/pos/receipts/${receipt.id}/lines/${lineId}`, { method: "PATCH", body: { quantity, discountPercent } }, setReceipt);
    focusScan();
  }

  async function removeLine(lineId: string) {
    if (!receipt) return;
    await run<ReceiptView>(`/api/v1/pos/receipts/${receipt.id}/lines/${lineId}`, { method: "DELETE" }, setReceipt);
    focusScan();
  }

  function finished(r: ReceiptView & { warnings?: { message: string }[] }) {
    setDone(r);
    setReceipt(null);
    setWarning(r.warnings?.length ? r.warnings.map((w) => w.message).join(" ") : null);
    router.refresh();
    focusScan();
  }

  const lines = receipt?.lines ?? [];
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <section aria-label="Bon" className="space-y-4">
        {canSell && (
          <form onSubmit={add} className="space-y-2" aria-label="Erfassen">
            <div role="tablist" aria-label="Was erfassen?" className="flex flex-wrap gap-1">
              {MODES.map((m) => (
                <button key={m.key} type="button" role="tab" aria-selected={mode === m.key} onClick={() => { setMode(m.key); focusScan(); }} className={cn("rounded-md border px-3 py-1.5 text-sm", mode === m.key ? "border-accent bg-accent-soft font-medium text-accent" : "text-muted-foreground hover:bg-muted")}>
                  {m.key === "code" ? <ScanBarcode className="mr-1 inline size-4" /> : m.key === "orderNumber" ? <ClipboardList className="mr-1 inline size-4" /> : <Undo2 className="mr-1 inline size-4" />}
                  {m.label}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <label htmlFor="pos-scan" className="sr-only">{MODES.find((m) => m.key === mode)!.label} erfassen</label>
              <Input id="pos-scan" ref={scanRef} className="h-12 text-lg" autoFocus autoComplete="off" value={input} onChange={(e) => setInput(e.target.value)} placeholder={MODES.find((m) => m.key === mode)!.placeholder} />
              <Button type="submit" size="lg" disabled={busy || !input.trim()}>{busy ? <Loader2 className="animate-spin" /> : <Plus />} Hinzufügen</Button>
            </div>
          </form>
        )}
        {error && <Alert variant="danger">{error}</Alert>}
        {done && (
          <Alert variant="success" title={`Bon ${done.number} abgeschlossen`}>
            <div className="flex flex-wrap items-center gap-3">
              {done.changeGiven && Number(done.changeGiven) > 0 ? <span className="text-2xl font-semibold tabular-nums" data-testid="pos-change">Rückgeld {euro(done.changeGiven)}</span> : Number(done.total) < 0 ? <span className="text-lg font-semibold">Auszahlung {euro(done.total.replace("-", ""))}</span> : <span>Bezahlt {euro(done.total)}</span>}
              <Button variant="outline" asChild><Link href={`/api/v1/pos/receipts/${done.id}/pdf`} target="_blank" prefetch={false}><Printer /> Bon drucken</Link></Button>
              {done.tse.status === "FAILED" && <span className="text-sm text-danger">TSE ausgefallen: der Ausfall steht auf dem Bon.</span>}
            </div>
          </Alert>
        )}
        {warning && <Alert variant="warning">{warning}</Alert>}
        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="w-full text-sm">
            <caption className="sr-only">Positionen des Bons</caption>
            <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
              <tr><th className="px-3 py-2">Artikel</th><th className="px-3 py-2 text-right">Menge</th><th className="px-3 py-2 text-right">Rabatt %</th><th className="px-3 py-2 text-right">Betrag</th><th className="px-3 py-2"><span className="sr-only">Aktionen</span></th></tr>
            </thead>
            <tbody>
              {lines.length === 0 && (
                <tr><td colSpan={5} className="px-3 py-10 text-center text-muted-foreground">{canSell ? "Artikel scannen, um zu beginnen." : "Kein Bon in Erfassung."}</td></tr>
              )}
              {lines.map((l) => (
                <tr key={l.id} className="border-b last:border-0">
                  <td className="px-3 py-2">
                    <div className="font-medium">{l.text}</div>
                    <div className="text-xs text-muted-foreground">
                      {l.kind === "PRODUCT" ? <>{l.articleNumber} · {euro(l.unitPrice)} je {l.unit}</> : l.order ? <>Zahlung ohne Warenbuchung · <Link className="hover:underline" href={`/orders/${l.order.id}`}>{l.order.number}</Link></> : l.customerReturn ? <>{qty(l.quantity)} × {euro(l.unitPrice)} · <Link className="hover:underline" href={`/returns/customer/${l.customerReturn.id}`}>{l.customerReturn.number}</Link></> : null}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {l.kind === "PRODUCT" && canSell ? (
                      <span className="inline-flex items-center gap-1">
                        <Button size="icon" variant="ghost" aria-label={`Menge ${l.text} verringern`} disabled={busy || Number(l.quantity) <= 1} onClick={() => changeLine(l.id, String(Number(l.quantity) - 1), l.discountPercent)}><Minus /></Button>
                        <span className="min-w-10 text-center">{qty(l.quantity)}</span>
                        <Button size="icon" variant="ghost" aria-label={`Menge ${l.text} erhöhen`} disabled={busy} onClick={() => changeLine(l.id, String(Number(l.quantity) + 1), l.discountPercent)}><Plus /></Button>
                      </span>
                    ) : (
                      qty(l.quantity)
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {l.kind === "PRODUCT" && canSell ? <DiscountInput key={l.discountPercent} line={l} disabled={busy} onSave={(d) => changeLine(l.id, l.quantity, d)} /> : "–"}
                  </td>
                  <td className={cn("px-3 py-2 text-right font-medium tabular-nums", Number(l.gross) < 0 && "text-danger")}>{euro(l.gross)}</td>
                  <td className="px-3 py-2 text-right">{canSell && <Button size="icon" variant="ghost" aria-label={`${l.text} entfernen`} disabled={busy} onClick={() => removeLine(l.id)}><Trash2 /></Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <aside aria-label="Bezahlen" className="space-y-4">
        <div className="rounded-md border bg-card p-4">
          <p className="text-sm text-muted-foreground">{receipt ? `Bon ${receipt.number}` : "Kein offener Bon"}{receipt?.customer ? ` · ${receipt.customer.name}` : ""}</p>
          <p className="text-4xl font-semibold tabular-nums" data-testid="pos-total">{euro(receipt?.total ?? "0")}</p>
          {receipt?.tse.status === "FAILED" && <p className="mt-1 text-xs text-danger">TSE nicht erreichbar: es wird weiter kassiert, der Ausfall steht auf dem Bon.</p>}
          {receipt?.tse.mode === "SIMULATION" && <p className="mt-1 text-xs text-muted-foreground">TSE-Simulation (Test/Schulung)</p>}
        </div>
        {receipt && canSell && lines.length > 0 && <PaymentPanel receipt={receipt} onDone={finished} onError={setError} />}
        {receipt && canSell && <VoidDialog receiptId={receipt.id} onDone={() => { setReceipt(null); setDone(null); router.refresh(); focusScan(); }} />}
      </aside>
    </div>
  );
}

function DiscountInput({ line, disabled, onSave }: { line: { id: string; text: string; discountPercent: string }; disabled: boolean; onSave: (v: string) => void }) {
  const [v, setV] = React.useState(qty(line.discountPercent));
  const save = () => {
    const n = v.trim() === "" ? "0" : v.replace(",", ".");
    if (Number(n) !== Number(line.discountPercent)) onSave(n);
  };
  return <Input aria-label={`Rabatt ${line.text} in Prozent`} className="ml-auto h-8 w-16 text-right" inputMode="decimal" value={v} disabled={disabled} onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }} />;
}

function quickAmounts(total: number): number[] {
  const set = new Set<number>([total]);
  for (const step of [5, 10, 20, 50, 100]) set.add(Math.ceil(total / step) * step);
  return [...set].filter((v) => v >= total).sort((a, b) => a - b).slice(0, 5);
}

function PaymentPanel({ receipt, onDone, onError }: { receipt: ReceiptView; onDone: (r: ReceiptView) => void; onError: (m: string | null) => void }) {
  const { busy, error, run } = useSubmit();
  const total = Number(receipt.total);
  const [tendered, setTendered] = React.useState("");
  const given = tendered.trim() ? toNum(tendered) : total;
  const change = Number.isFinite(given) ? Math.round((given - total) * 100) / 100 : NaN;
  const pay = (body: unknown) => {
    onError(null);
    return run<ReceiptView>(`/api/v1/pos/receipts/${receipt.id}/complete`, { body }, onDone);
  };
  const amount = receipt.total;
  if (total <= 0) {
    return (
      <div className="space-y-2 rounded-md border bg-card p-4">
        <p className="text-sm font-medium">{total < 0 ? `Auszahlung ${euro(-total)}` : "Bon über 0,00 €"}</p>
        {total < 0 ? (
          <div className="flex flex-wrap gap-2">
            <Button size="lg" variant="accent" disabled={busy} onClick={() => pay({ payments: [{ method: "CASH", amount }] })}><Banknote /> Bar auszahlen</Button>
            <Button size="lg" variant="outline" disabled={busy} onClick={() => pay({ payments: [{ method: "CARD", amount }] })}><CreditCard /> Auf Karte erstatten</Button>
          </div>
        ) : (
          <Button size="lg" variant="accent" disabled={busy} onClick={() => pay({ payments: [] })}><CheckCircle2 /> Abschließen</Button>
        )}
        {error && <Alert variant="danger">{error}</Alert>}
      </div>
    );
  }
  return (
    <div className="space-y-3 rounded-md border bg-card p-4">
      <Field label="Gegeben bar (€)" htmlFor="pos-tendered">
        <Input id="pos-tendered" inputMode="decimal" className="h-11 text-lg" value={tendered} onChange={(e) => setTendered(e.target.value)} placeholder={Number(amount).toLocaleString("de-DE", { minimumFractionDigits: 2 })} />
      </Field>
      <div className="flex flex-wrap gap-1">
        {quickAmounts(total).map((a) => (
          <Button key={a} type="button" size="sm" variant="outline" onClick={() => setTendered(a.toLocaleString("de-DE", { minimumFractionDigits: 2 }))}>{euro(a)}</Button>
        ))}
      </div>
      <p className="text-sm">Rückgeld: <span className={cn("font-semibold tabular-nums", change < 0 && "text-danger")}>{Number.isFinite(change) ? euro(Math.max(change, 0)) : "–"}</span>{change < 0 && " (zu wenig gegeben)"}</p>
      <div className="grid gap-2">
        <Button size="lg" variant="accent" disabled={busy || !(change >= 0)} onClick={() => pay({ payments: [{ method: "CASH", amount, tendered: tendered.trim() ? String(given) : null }] })}>{busy ? <Loader2 className="animate-spin" /> : <Banknote />} Bar bezahlen</Button>
        <Button size="lg" variant="outline" disabled={busy} onClick={() => pay({ payments: [{ method: "CARD", amount }] })}><CreditCard /> Karte bezahlt</Button>
      </div>
      <p className="text-xs text-muted-foreground">Kartenzahlung am Terminal durchführen und erst nach erfolgreicher Zahlung bestätigen.</p>
      {error && <Alert variant="danger">{error}</Alert>}
    </div>
  );
}

function VoidDialog({ receiptId, onDone }: { receiptId: string; onDone: () => void }) {
  const { busy, errors, error, run } = useSubmit();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="w-full"><X /> Bon abbrechen</Button>
      </DialogTrigger>
      <DialogContent title="Bon abbrechen" description="Der Bon bleibt mit Nummer erhalten und wird in der TSE als Abbruch protokolliert. Es wird nichts gebucht.">
        <form className="space-y-3 px-5 pb-5" onSubmit={async (e) => { e.preventDefault(); if (await run(`/api/v1/pos/receipts/${receiptId}/void`, { body: { reason } }, () => onDone())) setOpen(false); }}>
          <Field label="Grund" htmlFor="pos-void-reason">
            <Input id="pos-void-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} autoFocus />
            <FieldError errors={errors} name="reason" />
          </Field>
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" variant="danger" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Bon abbrechen</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ─── Einlage, Entnahme, Tagesabschluss ───────────────────────

export function CashMovementDialog({ registerId }: { registerId: string }) {
  const { busy, errors, error, run } = useSubmit();
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState({ kind: "CASH_OUT", amount: "", reason: "" });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline"><Banknote /> Einlage / Entnahme</Button>
      </DialogTrigger>
      <DialogContent title="Einlage oder Entnahme" description="Wird als eigener Beleg mit TSE-Signatur erfasst und im Tagesabschluss berücksichtigt.">
        <form className="space-y-3 px-5 pb-5" onSubmit={async (e) => { e.preventDefault(); if (await run(`/api/v1/pos/registers/${registerId}/cash-movements`, { body: v })) { setOpen(false); setV({ kind: "CASH_OUT", amount: "", reason: "" }); } }}>
          <Field label="Art" htmlFor="pos-cm-kind">
            <NativeSelect id="pos-cm-kind" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value })}>
              <option value="CASH_OUT">Entnahme (z. B. Bankeinzahlung)</option>
              <option value="CASH_IN">Einlage (z. B. Wechselgeld)</option>
            </NativeSelect>
          </Field>
          <Field label="Betrag (€)" htmlFor="pos-cm-amount">
            <Input id="pos-cm-amount" inputMode="decimal" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} />
            <FieldError errors={errors} name="amount" />
          </Field>
          <Field label="Grund" htmlFor="pos-cm-reason">
            <Input id="pos-cm-reason" value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} maxLength={200} />
            <FieldError errors={errors} name="reason" />
          </Field>
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" variant="accent" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Buchen</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CloseShiftForm({ shiftId, expectedCash }: { shiftId: string; expectedCash: string }) {
  const { busy, errors, error, run } = useSubmit();
  const [v, setV] = React.useState({ countedCash: "", note: "" });
  const counted = v.countedCash.trim() ? toNum(v.countedCash) : NaN;
  const diff = Number.isFinite(counted) ? Math.round((counted - Number(expectedCash)) * 100) / 100 : null;
  return (
    <form aria-label="Tagesabschluss" className="max-w-sm space-y-3" onSubmit={(e) => { e.preventDefault(); run(`/api/v1/pos/shifts/${shiftId}/close`, { body: v }); }}>
      <Field label="Gezähltes Bargeld (€)" htmlFor="pos-counted" hint={`Soll laut Belegen: ${euro(expectedCash)}`}>
        <Input id="pos-counted" inputMode="decimal" value={v.countedCash} onChange={(e) => setV({ ...v, countedCash: e.target.value })} />
        <FieldError errors={errors} name="countedCash" />
      </Field>
      {diff !== null && <p className={cn("text-sm", diff !== 0 && "font-medium text-danger")}>Differenz: {euro(diff)}</p>}
      <Field label="Bemerkung (optional)" htmlFor="pos-close-note">
        <Input id="pos-close-note" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} maxLength={500} />
      </Field>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" variant="accent" disabled={busy || !v.countedCash.trim()}>{busy ? <Loader2 className="animate-spin" /> : <FileText />} Tagesabschluss (Z-Bon) erstellen</Button>
      <p className="text-xs text-muted-foreground">Danach ist die Schicht abgeschlossen und unveränderlich. Für den nächsten Verkauf die Kasse neu öffnen.</p>
    </form>
  );
}

// ─── Kassenverwaltung ────────────────────────────────────────

type StoreOption = { id: string; code: string; name: string; locations: { id: string; code: string }[] };

export function RegisterCreateForm({ stores }: { stores: StoreOption[] }) {
  const { busy, errors, error, run } = useSubmit();
  const [v, setV] = React.useState({ storeId: stores[0]?.id ?? "", code: "", name: "", locationId: "" });
  const store = stores.find((s) => s.id === v.storeId);
  return (
    <form aria-label="Kasse anlegen" className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await run("/api/v1/pos/registers", { body: v })) setV({ ...v, code: "", name: "" }); }}>
      <Field label="Markt" htmlFor="reg-store">
        <NativeSelect id="reg-store" value={v.storeId} onChange={(e) => setV({ ...v, storeId: e.target.value, locationId: "" })}>
          {stores.map((s) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
        </NativeSelect>
        <FieldError errors={errors} name="storeId" />
      </Field>
      <Field label="Kassennummer" htmlFor="reg-code" hint="z. B. K1; erscheint in jeder Bonnummer">
        <Input id="reg-code" value={v.code} onChange={(e) => setV({ ...v, code: e.target.value })} maxLength={10} />
        <FieldError errors={errors} name="code" />
      </Field>
      <Field label="Name" htmlFor="reg-name">
        <Input id="reg-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} maxLength={100} placeholder="z. B. Hauptkasse Eingang" />
        <FieldError errors={errors} name="name" />
      </Field>
      <Field label="Lagerplatz für Verkäufe ohne Standardplatz" htmlFor="reg-loc">
        <NativeSelect id="reg-loc" value={v.locationId} onChange={(e) => setV({ ...v, locationId: e.target.value })}>
          <option value="">erster Lagerplatz des Marktes</option>
          {store?.locations.map((l) => <option key={l.id} value={l.id}>{l.code}</option>)}
        </NativeSelect>
        <FieldError errors={errors} name="locationId" />
      </Field>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" variant="accent" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Plus />} Kasse anlegen</Button>
    </form>
  );
}

export function RegisterActiveToggle({ id, name, locationId, isActive }: { id: string; name: string; locationId: string | null; isActive: boolean }) {
  const { busy, error, run } = useSubmit();
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => run(`/api/v1/pos/registers/${id}`, { method: "PATCH", body: { name, locationId, isActive: !isActive } })}>{isActive ? "Deaktivieren" : "Aktivieren"}</Button>
      {error && <span className="text-xs text-danger">{error}</span>}
    </span>
  );
}
