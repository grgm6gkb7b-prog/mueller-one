import {
  Activity,
  BarChart3,
  Boxes,
  Calculator,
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
  { slug: "inventory", label: "Inventory Management", description: "Bestände, Warenbewegungen, Reservierungen und Lagerstruktur", href: "/inventory", icon: Boxes, status: "partial", phase: 3, permission: "inventory.read", scope: ["Buch-, freier, reservierter, gesperrter und beschädigter Bestand je Lagerplatz", "Unveränderliches Stock Movement Ledger mit Storno per Gegenbuchung", "Ware im Zulauf aus offenen Bestellungen je Artikel"] },
  { slug: "procurement", label: "Procurement", description: "Bestellungen mit Freigabe, Bestellschein, Lieferverfolgung und Rechnungsprüfung", href: "/purchasing", icon: ShoppingCart, status: "partial", phase: 4, permission: "purchase.read", scope: ["Bestellungen mit Statusworkflow, Vier-Augen-Freigabe ab Wertgrenze und PDF-Bestellschein", "Bestellbestätigung, Teillieferungen, Rückstände und Überfälligkeit", "Rechnungsprüfung gegen Bestellung und Wareneingang mit Freigabe von Abweichungen", "Elektronische Übermittlung (E-Mail/EDI) folgt mit dem Integration Hub"] },
  { slug: "disposition", label: "Disposition", description: "Bestellvorschläge nach dem Bestellpunktverfahren", href: "/purchasing/suggestions", icon: Activity, status: "partial", phase: 4, permission: "purchase.read", scope: ["Bestellpunktverfahren mit Sicherheitsbestand, Lieferzeit und Absatz", "Rundung auf Verpackungseinheiten und Mindestbestellmengen", "Saison- und Prognoseverfahren folgen (Phase 6)"] },
  { slug: "goods-receiving", label: "Goods Receiving", description: "Digitaler Wareneingang mit Scanner, Differenzprotokoll und Einräumaufträgen", href: "/goods-receipts", icon: PackageCheck, status: "partial", phase: 3, permission: "receiving.process", scope: ["Scannen, Teil-, Über-, Unter- und Falschlieferungen, Beschädigungen", "Automatische Bestandsbuchung (idempotent), Einräum- und Preisschildaufträge", "Abgleich mit der Bestellung, Teillieferungen schreiben die Bestellung fort", "Rechnungsprüfung und Lieferschein-Upload offen (E7)"] },
  { slug: "pricing", label: "Pricing", description: "Kalkulation, Preishistorie, zeitgesteuerte Preise und Preisfreigaben", href: "/pricing", icon: Tag, status: "partial", phase: 2, permission: "price.read", scope: ["Einstandspreis, Kalkulationsaufschlag und Handelsspanne", "Zeitgesteuerte Preisänderungen und Aktionspreise", "Vier-Augen-Freigabe kritischer Änderungen", "Die eigene Kasse liest die Preise direkt; Test-CSV für Fremdsysteme"] },
  { slug: "label-studio", label: "Label Studio", description: "Preisschilder, Vorlagen, Druckwarteschlange und PDF-Druck", href: "/labels", icon: Tags, status: "partial", phase: 2, permission: "label.print", scope: ["Vorlagen mit Versionen, Vorschau und PDF-Druck", "Automatische Druckaufträge bei Preisänderung, Bestätigung der Auszeichnung", "Elektronische Preisschilder: nur Schnittstelle vorbereitet"] },
  { slug: "suppliers", label: "Supplier Center", description: "Lieferantenstamm, Konditionen und Lieferzeiten", href: "/suppliers", icon: Truck, status: "partial", phase: 4, permission: "supplier.read", scope: ["Lieferanten mit Kontakt, Mindestbestellwert, Frachtfreigrenze, Lieferzeit und Zahlungsbedingungen", "Lieferantenbewertung (Termintreue, Qualität) folgt"] },
  { slug: "assortment", label: "Assortment Management", description: "Sortimentssteuerung, ABC/XYZ, Langsamdreher", href: "/assortment", icon: LayoutGrid, status: "partial", phase: 5, permission: "assortment.read", scope: ["ABC nach Umsatz und XYZ nach Absatzschwankung aus dem Bestandsbuch, Matrix mit Empfehlungen", "Langsamdreher mit gebundenem Kapital und Reichweite, CSV-Export", "Übernahme der Klassen in den Artikelstamm mit Protokoll", "Deckungsbeitrag aus Kassenumsätzen folgt"] },
  { slug: "space", label: "Space Management", description: "Regalplätze, Facings und 2D-Marktplan", href: "/space", icon: LayoutGrid, status: "partial", phase: 5, permission: "space.read", scope: ["2D-Marktplan mit Regalen, Prüfung auf Überschneidung und Grundfläche", "Planogramm je Regal mit Böden, Facings und Kapazität", "Facing-Bewertung gegen den Absatz der letzten 90 Tage, verkaufte Artikel ohne Regalplatz", "Planung per Eingabe; Ziehen im Plan, Planogramm-Druck und Kassenumsätze folgen"] },
  { slug: "inventory-audit", label: "Inventory Audit", description: "Stichtags- und Teilinventur mit Blindzählung", href: "/stocktaking", icon: ClipboardCheck, status: "active", phase: 3, permission: "stocktaking.count" },
  { slug: "customers", label: "Customer Center", description: "Privat- und Gewerbekunden", href: "/customers", icon: Users, status: "partial", phase: 5, permission: "customer.read", scope: ["Privat- und Gewerbekunden mit Kontakt, Anschrift und USt-IdNr.", "Auftragshistorie je Kunde, Deaktivieren statt Löschen", "Kundenkonto, Kreditlimit und Löschkonzept folgen (E10)"] },
  { slug: "orders", label: "Order Management", description: "Angebote, Kundenaufträge, Click & Collect", href: "/orders", icon: ClipboardList, status: "partial", phase: 5, permission: "order.read", scope: ["Angebote und Aufträge mit Regalpreis, Rabatt und PDF (Angebot, Auftragsbestätigung, Abholschein)", "Reservierung aus freiem Bestand, Fehlware beim Lieferanten bestellen, Reservierung beim Wareneingang", "Teil- und Komplettausgabe mit Bestandsbuchung", "Bezahlung an der Kasse mit Zahlungsstand im Auftrag", "Online-Bestellungen folgen"] },
  { slug: "returns", label: "Returns Management", description: "Kunden- und Lieferantenretouren", href: "/returns", icon: Undo2, status: "partial", phase: 5, permission: "return.read", scope: ["Kundenretouren mit und ohne Auftrag, Einbuchung je Zustand (frei, gesperrt, beschädigt)", "Lieferantenretouren aus Wareneingang oder Bestand, Ausbuchung beim Versand", "Gutschriften mit Soll-Ist-Abgleich, Retourenbeleg und Rücksendeschein als PDF", "Erstattung an der Kasse über die Retourennummer (einmalig)"] },
  { slug: "pos", label: "Kasse", description: "Kassieren mit TSE, Bezahlung von Kundenaufträgen, Erstattung von Retouren, Tagesabschluss", href: "/pos", icon: Calculator, status: "partial", phase: 5, permission: "pos.read", scope: ["Scannen, Bar- und Kartenzahlung mit Rückgeld, Bon als PDF (80 mm) mit TSE-Daten und QR-Code", "Bezahlung von Kundenaufträgen und Erstattung gebuchter Kundenretouren ohne doppelte Bestandsbuchung", "Einlagen, Entnahmen, X- und Z-Bon mit Kassendifferenz", "Cloud-TSE fiskaly vorbereitet (bis zur Einrichtung TSE-Simulation); Kartenterminal (ZVT) und DSFinV-K-Export folgen"] },
  { slug: "promotions", label: "Promotion Center", description: "Aktionen und Aktionspreise", href: "/modules/promotions", icon: Megaphone, status: "planned", phase: 5 },
  { slug: "bi", label: "Business Intelligence", description: "KPI-Katalog und Analysen mit Drill-down", href: "/bi", icon: BarChart3, status: "partial", phase: 6, permission: "report.read", scope: ["15 Kennzahlen zu Umsatz, Rohertrag, Bestand, Einkauf und Kundenaufträgen mit Formel und Datenherkunft", "Zeitraum, Markt und Warengruppe mit Vergleich zur Vorperiode", "Drill-down: Verlauf, Warengruppen, Märkte, Artikel bzw. Lieferanten bis zum einzelnen Beleg", "Eigene Berichte, Export und geplante Auswertungen folgen"] },
  { slug: "workflow", label: "Workflow Center", description: "Aufgaben, Freigaben und Eskalationen", href: "/modules/workflow", icon: Workflow, status: "planned", phase: 6 },
  { slug: "integration", label: "Integration Hub", description: "Kasse, EDI (EANCOM), DATANORM, BMEcat, DATEV", href: "/modules/integration", icon: PlugZap, status: "planned", phase: 6, scope: ["CSV/Excel-Artikelimport ist bereits in Product Intelligence verfügbar"] },
  { slug: "retail-ai", label: "Retail AI", description: "KI-Assistent mit kontrolliertem Datenzugriff", href: "/modules/retail-ai", icon: Brain, status: "planned", phase: 6 },
  { slug: "administration", label: "Administration", description: "Benutzer, Rollen und Berechtigungen", href: "/administration", icon: Cog, status: "active", phase: 1, permission: "admin.users", scope: ["Benutzer anlegen, Rollen zuweisen, sperren, Passwort und Zwei-Faktor zurücksetzen", "Zwei-Faktor-Pflicht je Rolle, Rechtematrix, Änderungsverlauf"] },
];

export const STATUS_TEXT: Record<ModuleStatus, string> = {
  active: "Aktiv",
  partial: "Teilweise",
  planned: "Geplant",
};

export function findModule(slug: string) {
  return NAV_MODULES.find((m) => m.slug === slug);
}
