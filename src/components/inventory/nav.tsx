import Link from "next/link";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/inventory", label: "Bestand" },
  { href: "/inventory/journal", label: "Buchungsjournal" },
  { href: "/inventory/reservations", label: "Reservierungen" },
  { href: "/inventory/settings", label: "Lagerstruktur und Regeln" },
];

export function InventoryTabs({ current }: { current: string }) {
  return (
    <nav aria-label="Bereiche der Bestandsführung" className="flex flex-wrap gap-1 border-b">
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

/** Menge mit Vorzeichenfarbe */
export function Qty({ value, unit, signed }: { value: string; unit?: string; signed?: boolean }) {
  const n = Number(value);
  const text = n.toLocaleString("de-DE", { maximumFractionDigits: 3 });
  return (
    <span className={cn("tabular-nums whitespace-nowrap", n < 0 && "font-medium text-danger", n === 0 && "text-muted-foreground")}>
      {signed && n > 0 ? "+" : ""}
      {text}
      {unit ? <span className="ml-1 text-xs text-muted-foreground">{unit}</span> : null}
    </span>
  );
}
