import {
  Activity,
  BarChart3,
  Boxes,
  Brain,
  ClipboardCheck,
  ClipboardList,
  Cog,
  Gauge,
  LayoutGrid,
  type LucideIcon,
  Megaphone,
  Package,
  PackageCheck,
  PlugZap,
  ShoppingCart,
  Tag,
  Tags,
  Truck,
  Undo2,
  Users,
  Workflow,
} from "lucide-react";
import type { PermissionKey } from "@/server/authz/permissions";

/**
 * Fachliche Module der Hauptnavigation.
 * status "active": funktionsfähig und getestet; "partial": teilweise verfügbar; "planned": noch nicht implementiert.
 * Geplante Module führen auf eine Infoseite und behaupten keine Funktionalität.
 */
export type ModuleStatus = "active" | "partial" | "planned";

export type NavModule = {
  slug: string;
  label: string;
  description: string;
  href: string;
  icon: LucideIcon;
  status: ModuleStatus;
  phase: number;
  permission?: PermissionKey;
  scope?: string[];
};

export const NAV_MODULES: NavModule[] = [
  { slug: "control-center", label: "Control Center", description: "Überblick über Stammdatenqualität und letzte Aktivitäten", href: "/control-center", icon: Gauge, status: "partial", phase: 1, scope: ["Kennzahlen aus vorhandenen Artikeldaten", "Konfigurierbare Dashboards (geplant)"] },
  { slug: "products", label: "Product Intelligence", description: "Artikelstamm, Suche, Import, Datenqualität und Änderungshistorie", href: "/products", icon: Package, status: "active", phase: 1, permission: "product.read" },
  { slug: "inventory", label: "Inventory Management", description: "Bestände, Warenbewegungen, Reservierungen und Lagerstruktur", href: "/inventory", icon: Boxes, status: "partial", phase: 3, permission: "inventory.read", scope: ["Buch-, freier, reservierter, gesperrter und beschädigter Bestand je Lagerplatz", "Unveränderliches Stock Movement Ledger mit Storno per Gegenbuchung", "Offene Bestellmenge und Ware im Zulauf folgen mit dem Einkauf (Phase 4)"] },
  { slug: "procurement", label: "Procurement", description: "Bestellwesen und Bestellfreigaben", href: "/modules/procurement", icon: ShoppingCart, status: "planned", phase: 4, scope: ["Bestellungen mit Statusworkflow", "Bestellbestätigungen, Teillieferungen, Rückstände", "Bestellfreigaben"] },
  { slug: "disposition", label: "Disposition", description: "Bestellvorschläge auf Basis nachvollziehbarer Verfahren", href: "/modules/disposition", icon: Activity, status: "planned", phase: 4, scope: ["Bestellpunktverfahren mit Sicherheitsbestand und Wiederbeschaffungszeit", "Rundung auf Verpackungseinheiten und Mindestbestellmengen"] },
  { slug: "goods-receiving", label: "Goods Receiving", description: "Digitaler Wareneingang mit Scanner, Differenzprotokoll und Einräumaufträgen", href: "/goods-receipts", icon: PackageCheck, status: "partial", phase: 3, permission: "receiving.process", scope: ["Scannen, Teil-, Über-, Unter- und Falschlieferungen, Beschädigungen", "Automatische Bestandsbuchung (idempotent), Einräum- und Preisschildaufträge", "Abgleich mit Bestellungen und Rechnungen folgt mit dem Einkauf (Phase 4); Lieferschein-Upload offen (E7)"] },
  { slug: "pricing", label: "Pricing", description: "Kalkulation, Preishistorie, zeitgesteuerte Preise und Preisfreigaben", href: "/pricing", icon: Tag, status: "partial", phase: 2, permission: "price.read", scope: ["Einstandspreis, Kalkulationsaufschlag und Handelsspanne", "Zeitgesteuerte Preisänderungen und Aktionspreise", "Vier-Augen-Freigabe kritischer Änderungen", "Kassenübergabe nur als Test-CSV (Kassensystem offen, E1)"] },
  { slug: "label-studio", label: "Label Studio", description: "Preisschilder, Vorlagen, Druckwarteschlange und PDF-Druck", href: "/labels", icon: Tags, status: "partial", phase: 2, permission: "label.print", scope: ["Vorlagen mit Versionen, Vorschau und PDF-Druck", "Automatische Druckaufträge bei Preisänderung, Bestätigung der Auszeichnung", "Elektronische Preisschilder: nur Schnittstelle vorbereitet"] },
  { slug: "suppliers", label: "Supplier Center", description: "Lieferantenstamm und Lieferantenbewertung", href: "/modules/suppliers", icon: Truck, status: "planned", phase: 1, scope: ["Lieferantenstammdaten pflegen (Zuordnung zu Artikeln ist bereits im Artikelstamm möglich)", "Konditionen und Bewertungen (Phase 4)"] },
  { slug: "assortment", label: "Assortment Management", description: "Sortimentssteuerung, ABC/XYZ, Langsamdreher", href: "/modules/assortment", icon: LayoutGrid, status: "planned", phase: 5 },
  { slug: "space", label: "Space Management", description: "Regalplätze, Facings und 2D-Marktplan", href: "/modules/space", icon: LayoutGrid, status: "planned", phase: 5 },
  { slug: "inventory-audit", label: "Inventory Audit", description: "Stichtags- und Teilinventur mit Blindzählung", href: "/stocktaking", icon: ClipboardCheck, status: "active", phase: 3, permission: "stocktaking.count" },
  { slug: "customers", label: "Customer Center", description: "Privat- und Gewerbekunden", href: "/modules/customers", icon: Users, status: "planned", phase: 5 },
  { slug: "orders", label: "Order Management", description: "Angebote, Kundenaufträge, Click & Collect", href: "/modules/orders", icon: ClipboardList, status: "planned", phase: 5 },
  { slug: "returns", label: "Returns Management", description: "Kunden- und Lieferantenretouren", href: "/modules/returns", icon: Undo2, status: "planned", phase: 5 },
  { slug: "promotions", label: "Promotion Center", description: "Aktionen und Aktionspreise", href: "/modules/promotions", icon: Megaphone, status: "planned", phase: 5 },
  { slug: "bi", label: "Business Intelligence", description: "KPI-Katalog und Analysen mit Drill-down", href: "/modules/bi", icon: BarChart3, status: "planned", phase: 6 },
  { slug: "workflow", label: "Workflow Center", description: "Aufgaben, Freigaben und Eskalationen", href: "/modules/workflow", icon: Workflow, status: "planned", phase: 6 },
  { slug: "integration", label: "Integration Hub", description: "Kasse, EDI (EANCOM), DATANORM, BMEcat, DATEV", href: "/modules/integration", icon: PlugZap, status: "planned", phase: 6, scope: ["CSV/Excel-Artikelimport ist bereits in Product Intelligence verfügbar"] },
  { slug: "retail-ai", label: "Retail AI", description: "KI-Assistent mit kontrolliertem Datenzugriff", href: "/modules/retail-ai", icon: Brain, status: "planned", phase: 6 },
  { slug: "administration", label: "Administration", description: "Benutzer, Rollen und Berechtigungen", href: "/administration", icon: Cog, status: "partial", phase: 1, permission: "admin.users", scope: ["Rollen- und Rechteübersicht, Benutzerliste (nur lesend)", "Benutzer anlegen/bearbeiten und MFA (geplant)"] },
];

export const STATUS_TEXT: Record<ModuleStatus, string> = {
  active: "Aktiv",
  partial: "Teilweise",
  planned: "Geplant",
};

export function findModule(slug: string) {
  return NAV_MODULES.find((m) => m.slug === slug);
}
