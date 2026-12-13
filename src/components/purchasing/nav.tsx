import Link from "next/link";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/purchasing", label: "Bestellungen" },
  { href: "/purchasing/suggestions", label: "Bestellvorschlag" },
  { href: "/purchasing/invoices", label: "Rechnungen" },
  { href: "/purchasing/ratings", label: "Bewertung" },
  { href: "/suppliers", label: "Lieferanten" },
  { href: "/purchasing/settings", label: "Einkaufsregeln" },
];

export function PurchasingTabs({ current }: { current: string }) {
  return (
    <nav aria-label="Bereiche des Einkaufs" className="flex flex-wrap gap-1 border-b print:hidden">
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
