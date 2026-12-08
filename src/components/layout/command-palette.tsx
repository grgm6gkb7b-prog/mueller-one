"use client";
import { Command } from "cmdk";
import { FilePlus2, Package, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { NAV_MODULES } from "./navigation";

type Hit = { id: string; articleNumber: string; name: string };

const itemClass =
  "flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm aria-selected:bg-muted data-[selected=true]:bg-muted";

export function CommandPalette({ open, onOpenChange, permissions }: { open: boolean; onOpenChange: (o: boolean) => void; permissions: string[] }) {
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const [hits, setHits] = React.useState<Hit[]>([]);

  React.useEffect(() => {
    if (!open || query.trim().length < 2 || !permissions.includes("product.read")) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/v1/products?pageSize=8&q=${encodeURIComponent(query.trim())}`, { signal: ctrl.signal });
        if (res.ok) setHits((await res.json()).items);
      } catch {
        /* abgebrochen */
      }
    }, 200);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [query, open, permissions]);

  const shownHits = open && query.trim().length >= 2 ? hits : [];

  const go = (href: string) => {
    onOpenChange(false);
    setQuery("");
    router.push(href);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Befehlspalette" className="max-w-xl p-0" hideClose>
        <Command label="Befehlspalette" shouldFilter={true} className="flex flex-col">
          <Command.Input
            value={query}
            onValueChange={setQuery}
            placeholder="Modul, Aktion oder Artikel suchen …"
            className="h-12 w-full border-b bg-transparent px-4 text-sm outline-none"
          />
          <Command.List className="max-h-[60vh] overflow-y-auto p-2">
            <Command.Empty className="px-3 py-6 text-center text-sm text-muted-foreground">Keine Treffer.</Command.Empty>
            {shownHits.length > 0 && (
              <Command.Group heading="Artikel" className="text-xs text-muted-foreground [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1">
                {shownHits.map((h) => (
                  <Command.Item key={h.id} value={`artikel ${h.articleNumber} ${h.name} ${query}`} onSelect={() => go(`/products/${h.id}`)} className={itemClass}>
                    <Package className="size-4 text-muted-foreground" />
                    <span className="font-mono text-xs text-muted-foreground">{h.articleNumber}</span>
                    <span className="truncate text-foreground">{h.name}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}
            <Command.Group heading="Aktionen" className="text-xs text-muted-foreground [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1">
              {permissions.includes("product.create") && (
                <Command.Item value="neuer artikel anlegen" onSelect={() => go("/products/new")} className={itemClass}>
                  <FilePlus2 className="size-4" /> <span className="text-foreground">Neuen Artikel anlegen</span>
                </Command.Item>
              )}
              {permissions.includes("product.import") && (
                <Command.Item value="artikel importieren csv excel" onSelect={() => go("/products/import")} className={itemClass}>
                  <Upload className="size-4" /> <span className="text-foreground">Artikel importieren (CSV/Excel)</span>
                </Command.Item>
              )}
            </Command.Group>
            <Command.Group heading="Module" className="text-xs text-muted-foreground [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1">
              {NAV_MODULES.filter((m) => !m.permission || permissions.includes(m.permission)).map((m) => (
                <Command.Item key={m.slug} value={`${m.label} ${m.description}`} onSelect={() => go(m.href)} className={itemClass}>
                  <m.icon className="size-4" />
                  <span className="text-foreground">{m.label}</span>
                  {m.status === "planned" && <span className="ml-auto text-[10px] uppercase tracking-wide">geplant</span>}
                </Command.Item>
              ))}
            </Command.Group>
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
