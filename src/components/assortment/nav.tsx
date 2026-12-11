import Link from "next/link";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/assortment", label: "ABC/XYZ-Analyse" },
  { href: "/assortment?view=SLOW", label: "Langsamdreher" },
  { href: "/assortment/settings", label: "Vorgaben" },
];

export function AssortmentTabs({ current }: { current: string }) {
  return (
    <nav aria-label="Bereiche der Sortimentssteuerung" className="flex flex-wrap gap-1 border-b print:hidden">
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={current === t.href ? "page" : undefined}
          className={cn("-mb-px border-b-2 px-3 py-2 text-sm", current === t.href ? "border-accent font-medium" : "border-transparent text-muted-foreground hover:text-foreground")}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

/** Kleiner Absatzverlauf je Periode (älteste links) als SVG ohne Bibliothek */
export function Sparkline({ values, label }: { values: string[]; label: string }) {
  const nums = values.map(Number);
  const max = Math.max(...nums, 0);
  const w = 72;
  const h = 20;
  if (nums.length < 2 || max === 0) return <span className="text-xs text-muted-foreground">–</span>;
  const step = w / (nums.length - 1);
  const points = nums.map((v, i) => `${(i * step).toFixed(1)},${(h - 2 - (v / max) * (h - 4)).toFixed(1)}`).join(" ");
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} className="text-accent">
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}
