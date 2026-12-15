"use client";
import { ChevronRight, LogOut, Menu, UserCog, Moon, PanelLeftClose, PanelLeftOpen, Search, Sun, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/feedback";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";
import { CommandPalette } from "./command-palette";
import { NAV_MODULES, type NavModule } from "./navigation";

export type ShellUser = { name: string; email: string; roles: string[]; permissions: string[] };
export type ShellOrg = { name: string; isDemo: boolean };

const SIDEBAR_KEY = "m1.sidebar.collapsed";

function NavItem({ item, collapsed, active, onNavigate }: { item: NavModule; collapsed: boolean; active: boolean; onNavigate?: () => void }) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      title={collapsed ? `${item.label}${item.status === "planned" ? " (geplant)" : ""}` : undefined}
      className={cn(
        "group relative flex items-center gap-3 rounded-md px-2.5 py-1.5 text-sm text-sidebar-foreground/85 hover:bg-sidebar-active hover:text-white",
        active && "bg-sidebar-active text-white before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded before:bg-[var(--ring)]",
        item.status === "planned" && "text-sidebar-muted",
        collapsed && "justify-center px-0",
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      {!collapsed && (
        <>
          <span className="truncate">{item.label}</span>
          {item.status === "planned" && <span className="ml-auto text-[10px] uppercase tracking-wide text-sidebar-muted">geplant</span>}
        </>
      )}
    </Link>
  );
}

export function AppShell({ user, org, children }: { user: ShellUser; org: ShellOrg; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();
  const [collapsed, setCollapsed] = React.useState(false);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const searchRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    setCollapsed(localStorage.getItem(SIDEBAR_KEY) === "1");
  }, []);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      } else if (e.key === "/" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement)) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((c) => {
      localStorage.setItem(SIDEBAR_KEY, c ? "0" : "1");
      return !c;
    });
  };

  const visible = NAV_MODULES.filter((m) => !m.permission || user.permissions.includes(m.permission));
  const isActive = (m: NavModule) => pathname === m.href || pathname.startsWith(m.href + "/");

  const signOut = async () => {
    await authClient.signOut();
    router.push("/login");
    router.refresh();
  };

  // Geplante Module stehen gesammelt und eingeklappt am Ende, damit die Navigation ohne Scrollen passt
  const ready = visible.filter((m) => m.status !== "planned");
  const planned = visible.filter((m) => m.status === "planned");
  const nav = (isCollapsed: boolean, onNavigate?: () => void) => (
    <nav aria-label="Hauptnavigation" className="flex flex-1 flex-col gap-px overflow-y-auto px-2 py-2">
      {ready.map((m) => (
        <NavItem key={m.slug} item={m} collapsed={isCollapsed} active={isActive(m)} onNavigate={onNavigate} />
      ))}
      {planned.length > 0 && (
        <details className="group mt-1" open={planned.some(isActive)}>
          <summary
            className={cn(
              "flex cursor-pointer list-none items-center gap-2 rounded-md px-2.5 py-1.5 text-[11px] uppercase tracking-wide text-sidebar-muted hover:text-white [&::-webkit-details-marker]:hidden",
              isCollapsed && "justify-center px-0",
            )}
            title={isCollapsed ? "Geplante Module" : undefined}
          >
            <ChevronRight className="size-3.5 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
            {!isCollapsed && <span>Geplant ({planned.length})</span>}
          </summary>
          <div className="flex flex-col gap-px">
            {planned.map((m) => (
              <NavItem key={m.slug} item={m} collapsed={isCollapsed} active={isActive(m)} onNavigate={onNavigate} />
            ))}
          </div>
        </details>
      )}
    </nav>
  );

  const brand = (isCollapsed: boolean) => (
    <Link href="/control-center" className={cn("flex h-12 shrink-0 items-center gap-2 border-b border-white/10 px-4 text-white", isCollapsed && "justify-center px-0")}>
      <span className="grid size-7 place-items-center rounded-md bg-[#a75f2c] text-xs font-bold text-white" aria-hidden>
        M1
      </span>
      {!isCollapsed && (
        <span className="leading-tight">
          <span className="block text-sm font-semibold tracking-wide">MÜLLER ONE</span>
          <span className="block text-[10px] uppercase tracking-wider text-sidebar-muted">Warenwirtschaft</span>
        </span>
      )}
    </Link>
  );

  return (
    <div className="flex min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-card focus:px-3 focus:py-2">
        Zum Inhalt springen
      </a>

      {/* Desktop-/Tablet-Sidebar */}
      <aside className={cn("sticky top-0 hidden h-dvh shrink-0 flex-col bg-sidebar md:flex", collapsed ? "w-16" : "w-64")}>
        {brand(collapsed)}
        {nav(collapsed)}
        <button
          type="button"
          onClick={toggleCollapsed}
          className="flex h-9 shrink-0 items-center justify-center gap-2 border-t border-white/10 text-xs text-sidebar-muted hover:text-white"
          aria-label={collapsed ? "Navigation ausklappen" : "Navigation einklappen"}
        >
          {collapsed ? <PanelLeftOpen className="size-4" /> : <><PanelLeftClose className="size-4" /> Einklappen</>}
        </button>
      </aside>

      {/* Mobile Navigation */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-black/50" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-72 flex-col bg-sidebar">
            <div className="flex items-center justify-between pr-2">
              {brand(false)}
              <Button variant="ghost" size="icon" className="text-white hover:bg-sidebar-active" onClick={() => setMobileOpen(false)} aria-label="Navigation schließen">
                <X />
              </Button>
            </div>
            {nav(false, () => setMobileOpen(false))}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {org.isDemo && (
          <div className="bg-accent px-4 py-1 text-center text-xs font-medium text-accent-foreground" role="note">
            DEMODATEN – Mandant „{org.name}“ enthält ausschließlich synthetische Testdaten.
          </div>
        )}
        <header className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b bg-background/95 px-3 backdrop-blur sm:px-5">
          <Button variant="ghost" size="icon" className="md:hidden" onClick={() => setMobileOpen(true)} aria-label="Navigation öffnen">
            <Menu />
          </Button>
          <form
            role="search"
            className="relative flex-1 sm:max-w-md"
            onSubmit={(e) => {
              e.preventDefault();
              const q = new FormData(e.currentTarget).get("q")?.toString().trim();
              if (q) router.push(`/products?q=${encodeURIComponent(q)}&scan=1`);
            }}
          >
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input
              ref={searchRef}
              name="q"
              type="search"
              autoComplete="off"
              placeholder="Artikel suchen oder Barcode scannen …"
              aria-label="Globale Artikelsuche (auch Barcode-Scanner)"
              className="h-9 w-full rounded-md border border-input bg-card pl-8 pr-14 text-sm"
            />
            <span className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 sm:block">
              <Kbd>/</Kbd>
            </span>
          </form>
          <Button variant="outline" size="sm" className="hidden gap-1 sm:inline-flex" onClick={() => setPaletteOpen(true)} title="Befehlspalette öffnen">
            Befehle <Kbd>Strg K</Kbd>
          </Button>
          <div className="ml-auto flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label={resolvedTheme === "dark" ? "Hellen Modus aktivieren" : "Dunklen Modus aktivieren"}
              onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
            >
              <Sun className="hidden dark:block" />
              <Moon className="dark:hidden" />
            </Button>
            <Link href="/account" className="hidden rounded-md px-2 py-1 text-right leading-tight hover:bg-muted lg:block" title="Mein Konto">
              <div className="text-sm font-medium">{user.name}</div>
              <div className="text-xs text-muted-foreground">{user.roles.join(", ") || "Keine Rolle"}</div>
            </Link>
            <Button asChild variant="ghost" size="icon" className="lg:hidden">
              <Link href="/account" aria-label="Mein Konto" title="Mein Konto"><UserCog /></Link>
            </Button>
            <Button variant="ghost" size="icon" onClick={signOut} aria-label="Abmelden" title="Abmelden">
              <LogOut />
            </Button>
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-[1600px] flex-1 px-3 py-4 sm:px-5 sm:py-4">
          {children}
        </main>
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t px-5 py-2 text-xs text-muted-foreground">
          <span>MÜLLER ONE · Entwicklungsstand</span>
          <span className="flex items-center gap-2">
            <Badge variant="outline">{org.name}</Badge>
          </span>
        </footer>
      </div>

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} permissions={user.permissions} />
    </div>
  );
}
