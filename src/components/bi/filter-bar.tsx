"use client";

import { usePathname, useRouter } from "next/navigation";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";

type Option = { id: string; label: string };
type Filter = { from: string; to: string; storeId: string | null; categoryId: string | null };

const berlinToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function presets(today: string): { label: string; from: string; to: string }[] {
  const [y, m] = today.split("-").map(Number) as [number, number];
  const monthStart = `${today.slice(0, 8)}01`;
  const prevEnd = addDays(monthStart, -1);
  return [
    { label: "Letzte 7 Tage", from: addDays(today, -6), to: today },
    { label: "Letzte 30 Tage", from: addDays(today, -29), to: today },
    { label: "Laufender Monat", from: monthStart, to: today },
    { label: "Vormonat", from: `${prevEnd.slice(0, 8)}01`, to: prevEnd },
    { label: "Letzte 12 Monate", from: `${y - 1}-${String(m).padStart(2, "0")}-01`, to: today },
    { label: "Laufendes Jahr", from: `${y}-01-01`, to: today },
  ];
}

/** Filter in einer Zeile über den Kennzahlen; jede Änderung lädt die Seite mit neuen Parametern. */
export function BiFilterBar({ filter, stores, categories, showCategory = true, showStore = true, label = "Filter der Kennzahlen" }: { filter: Filter; stores: Option[]; categories: Option[]; showCategory?: boolean; showStore?: boolean; label?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, start] = React.useTransition();
  const go = (next: Partial<Filter>) => {
    const v = { ...filter, ...next };
    const q = new URLSearchParams({ from: v.from, to: v.to });
    if (v.storeId) q.set("storeId", v.storeId);
    if (v.categoryId) q.set("categoryId", v.categoryId);
    start(() => router.push(`${pathname}?${q}`));
  };
  const today = berlinToday();
  const active = presets(today).find((p) => p.from === filter.from && p.to === filter.to)?.label ?? "";
  return (
    <div role="search" aria-label={label} aria-busy={pending} className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-3">
      <label className="space-y-1 text-sm">
        <span className="block text-muted-foreground">Zeitraum</span>
        <NativeSelect aria-label="Zeitraum" value={active} onChange={(e) => { const p = presets(today).find((x) => x.label === e.target.value); if (p) go({ from: p.from, to: p.to }); }} className="w-44">
          {!active && <option value="">frei gewählt</option>}
          {presets(today).map((p) => <option key={p.label} value={p.label}>{p.label}</option>)}
        </NativeSelect>
      </label>
      <label className="space-y-1 text-sm">
        <span className="block text-muted-foreground">von</span>
        <Input type="date" aria-label="von" value={filter.from} max={filter.to} onChange={(e) => e.target.value && go({ from: e.target.value })} className="w-40" />
      </label>
      <label className="space-y-1 text-sm">
        <span className="block text-muted-foreground">bis</span>
        <Input type="date" aria-label="bis" value={filter.to} min={filter.from} onChange={(e) => e.target.value && go({ to: e.target.value })} className="w-40" />
      </label>
      {showStore && (<label className="space-y-1 text-sm">
        <span className="block text-muted-foreground">Markt</span>
        <NativeSelect aria-label="Markt" value={filter.storeId ?? ""} onChange={(e) => go({ storeId: e.target.value || null })} className="w-48">
          <option value="">alle Märkte</option>
          {stores.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </NativeSelect>
      </label>)}
      {showCategory && (
        <label className="space-y-1 text-sm">
          <span className="block text-muted-foreground">Warengruppe</span>
          <NativeSelect aria-label="Warengruppe" value={filter.categoryId ?? ""} onChange={(e) => go({ categoryId: e.target.value || null })} className="w-52">
            <option value="">alle Warengruppen</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </NativeSelect>
        </label>
      )}
      {(filter.storeId || filter.categoryId) && (
        <Button variant="ghost" size="sm" onClick={() => go({ storeId: null, categoryId: null })}>Filter zurücksetzen</Button>
      )}
    </div>
  );
}
