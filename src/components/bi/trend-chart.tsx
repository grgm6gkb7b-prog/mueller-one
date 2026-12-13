"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Unit } from "@/modules/bi/catalog";
import { formatKpi } from "./format";

export type TrendDatum = { label: string; title: string; value: number | null; raw: string | null };

/** Verlauf einer Kennzahl je Woche oder Monat (eine Reihe, Werte im Tooltip und in der Tabelle darunter). */
export function TrendChart({ data, unit, label, max }: { data: TrendDatum[]; unit: Unit; label: string; max?: number }) {
  const tick = (v: number) => (unit === "PERCENT" ? `${Math.round(v * 100)} %` : unit === "EUR" ? (Math.abs(v) >= 1000 ? `${Math.round(v / 1000).toLocaleString("de-DE")} T€` : `${Math.round(v).toLocaleString("de-DE")} €`) : v.toLocaleString("de-DE", { maximumFractionDigits: 1 }));
  return (
    <div className="h-60 w-full" role="img" aria-label={`Verlauf ${label}: ${data.map((d) => `${d.title} ${formatKpi(d.raw, unit)}`).join(", ")}`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
          <XAxis dataKey="label" tick={{ fontSize: 12, fill: "var(--muted-foreground)" }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={12} />
          <YAxis domain={max === undefined ? undefined : [0, max]} tickFormatter={tick} width={64} tick={{ fontSize: 12, fill: "var(--muted-foreground)" }} axisLine={false} tickLine={false} />
          <Tooltip
            cursor={{ fill: "var(--muted)" }}
            contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 12, color: "var(--foreground)" }}
            labelFormatter={(_l, p) => (p?.[0]?.payload as TrendDatum | undefined)?.title ?? ""}
            formatter={(_v, _n, p) => [formatKpi((p.payload as TrendDatum).raw, unit), label]}
          />
          <Bar dataKey="value" fill="var(--accent)" radius={[4, 4, 0, 0]} maxBarSize={48} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
