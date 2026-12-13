/**
 * Zentrale Definition aller Berechtigungen und Systemrollen.
 *
 * Die Datenbanktabellen `permissions`, `roles` und `role_permissions` werden aus diesen
 * Konstanten befüllt (prisma/seed.ts). Serverseitige Prüfungen verwenden ausschließlich
 * die hier definierten Schlüssel, damit Tippfehler zur Compile-Zeit auffallen.
 */
export const PERMISSIONS = {
  "product.read": { module: "products", description: "Artikel anzeigen und suchen" },
  "product.create": { module: "products", description: "Artikel anlegen" },
  "product.update": { module: "products", description: "Artikel bearbeiten" },
  "product.status": { module: "products", description: "Sortimentsstatus ändern (z. B. sperren, auslisten)" },
  "product.import": { module: "products", description: "Artikel importieren (CSV/Excel)" },
  "product.export": { module: "products", description: "Artikellisten exportieren" },
  "product.history": { module: "products", description: "Änderungshistorie von Artikeln einsehen" },
  "supplier.read": { module: "suppliers", description: "Lieferanten anzeigen" },
  "supplier.manage": { module: "suppliers", description: "Lieferanten anlegen und pflegen (Kontakt, Konditionen, Lieferzeiten)" },
  "price.read": { module: "pricing", description: "Preise, Kalkulation und Preishistorie einsehen" },
  "price.manage": { module: "pricing", description: "Preisänderungen beantragen, Kalkulation und Einkaufskonditionen pflegen" },
  "price.approve": { module: "pricing", description: "Preisänderungen freigeben oder ablehnen (Vier-Augen-Prinzip)" },
  "price.settings": { module: "pricing", description: "Preisregeln, Freigabeschwellen und Kassenübergabe verwalten" },
  "label.print": { module: "labels", description: "Druckaufträge für Etiketten anlegen, drucken und bestätigen" },
  "label.design": { module: "labels", description: "Etikettenvorlagen gestalten" },
  "inventory.read": { module: "inventory", description: "Bestände, Warenbewegungen und Reservierungen einsehen" },
  "inventory.post": { module: "inventory", description: "Bestandsbuchungen erfassen (Umlagerung, Abschrift, Bruch, Retouren …)" },
  "inventory.reverse": { module: "inventory", description: "Bestandsbuchungen und gebuchte Wareneingänge stornieren (Gegenbuchung)" },
  "inventory.reserve": { module: "inventory", description: "Ware reservieren, Reservierungen auflösen und ausgeben" },
  "inventory.settings": { module: "inventory", description: "Lagerstruktur und Bestandsregeln verwalten" },
  "receiving.process": { module: "receiving", description: "Wareneingänge erfassen, scannen und buchen" },
  "stocktaking.count": { module: "stocktaking", description: "Inventur zählen (Blindzählung)" },
  "stocktaking.manage": { module: "stocktaking", description: "Inventuren anlegen, auswerten, Nachzählung anfordern und Differenzen buchen" },
  "purchase.read": { module: "purchasing", description: "Bestellungen, Ware im Zulauf und Bestellvorschläge einsehen" },
  "purchase.order": { module: "purchasing", description: "Bestellungen anlegen, bearbeiten, übermitteln und abschließen" },
  "purchase.approve": { module: "purchasing", description: "Bestellungen über der Freigabeschwelle freigeben oder ablehnen (Vier-Augen-Prinzip)" },
  "purchase.settings": { module: "purchasing", description: "Einkaufsregeln verwalten (Freigabeschwelle, Bedarfszeitraum)" },
  "customer.read": { module: "customers", description: "Kunden anzeigen" },
  "customer.manage": { module: "customers", description: "Kunden anlegen und pflegen (Kontakt, Anschrift, Deaktivierung)" },
  "order.read": { module: "orders", description: "Angebote und Kundenaufträge einsehen" },
  "order.manage": { module: "orders", description: "Angebote und Kundenaufträge anlegen, bestätigen, reservieren und stornieren" },
  "order.fulfill": { module: "orders", description: "Ware aus Kundenaufträgen ausgeben (Abholung, Lieferung)" },
  "assortment.read": { module: "assortment", description: "Sortimentsanalyse (ABC/XYZ, Langsamdreher) einsehen" },
  "assortment.manage": { module: "assortment", description: "ABC/XYZ-Klassen in den Artikelstamm übernehmen und Analysevorgaben ändern" },
  "return.read": { module: "returns", description: "Kunden- und Lieferantenretouren einsehen" },
  "return.customer": { module: "returns", description: "Kundenretouren erfassen, buchen und stornieren" },
  "return.supplier": { module: "returns", description: "Lieferantenretouren erfassen, versenden, Gutschrift erfassen und stornieren" },
  "space.read": { module: "space", description: "Marktplan, Regale und Platzierungen einsehen" },
  "space.manage": { module: "space", description: "Regale anlegen und platzieren, Facings ändern, Grundfläche pflegen" },
  "pos.read": { module: "pos", description: "Kassenbelege, Schichten und Tagesabschlüsse einsehen" },
  "pos.sell": { module: "pos", description: "Kasse öffnen, kassieren, Kundenaufträge und Retouren abrechnen, Einlagen/Entnahmen und Tagesabschluss" },
  "pos.manage": { module: "pos", description: "Kassen anlegen und verwalten, Unternehmensdaten für Kassenbelege pflegen" },
  "pos.export": { module: "pos", description: "Kassendaten nach DSFinV-K für Betriebsprüfung und Kassennachschau exportieren" },
  "admin.users": { module: "administration", description: "Benutzer und Rollen einsehen" },
  "report.read": { module: "bi", description: "Kennzahlen und Auswertungen (Umsatz, Rohertrag, Bestand, Einkauf) einsehen" },
  "admin.manage": { module: "administration", description: "Benutzer anlegen, sperren, Rollen zuweisen, Passwort und Zwei-Faktor zurücksetzen, MFA-Pflicht je Rolle festlegen" },
} as const;

export type PermissionKey = keyof typeof PERMISSIONS;

export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as PermissionKey[];

export type RoleDefinition = {
  key: string;
  name: string;
  description: string;
  /** Voreinstellung der MFA-Pflicht beim Anlegen der Rolle (danach in der Administration änderbar, außer ADMIN). */
  requiresMfa?: boolean;
  permissions: readonly PermissionKey[];
};

/** Systemrollen eines Baumarkts. Rollen sind je Organisation angelegt. */
export const SYSTEM_ROLES: readonly RoleDefinition[] = [
  {
    key: "ADMIN",
    name: "Administration",
    description: "Vollzugriff inkl. Benutzerverwaltung",
    requiresMfa: true,
    permissions: ALL_PERMISSIONS,
  },
  {
    key: "MARKTLEITUNG",
    name: "Marktleitung",
    description: "Fachlicher Vollzugriff auf Artikel, ohne Systemadministration",
    requiresMfa: true,
    permissions: [
      "product.read",
      "product.create",
      "product.update",
      "product.status",
      "product.import",
      "product.export",
      "product.history",
      "supplier.read",
      "price.read",
      "price.manage",
      "price.approve",
      "price.settings",
      "label.print",
      "label.design",
      "inventory.read",
      "inventory.post",
      "inventory.reverse",
      "inventory.reserve",
      "inventory.settings",
      "receiving.process",
      "stocktaking.count",
      "stocktaking.manage",
      "supplier.manage",
      "purchase.read",
      "purchase.order",
      "purchase.approve",
      "purchase.settings",
      "customer.read",
      "customer.manage",
      "order.read",
      "order.manage",
      "order.fulfill",
      "assortment.read",
      "assortment.manage",
      "return.read",
      "return.customer",
      "return.supplier",
      "space.read",
      "space.manage",
      "pos.read",
      "pos.sell",
      "pos.manage",
      "pos.export",
      "report.read",
    ],
  },
  {
    key: "STAMMDATEN",
    name: "Stammdatenpflege",
    description: "Pflegt Artikelstammdaten und Importe",
    permissions: [
      "product.read",
      "product.create",
      "product.update",
      "product.import",
      "product.export",
      "product.history",
      "supplier.read",
      "supplier.manage",
      "price.read",
      "label.print",
      "label.design",
      "inventory.read",
      "assortment.read",
      "space.read",
    ],
  },
  {
    key: "EINKAUF",
    name: "Einkauf",
    description: "Pflegt Lieferanten und Einkaufsdaten, bestellt, kalkuliert Preise",
    permissions: ["product.read", "product.update", "product.export", "product.history", "supplier.read", "supplier.manage", "price.read", "price.manage", "inventory.read", "receiving.process", "purchase.read", "purchase.order", "customer.read", "order.read", "assortment.read", "assortment.manage", "return.read", "return.supplier", "space.read", "space.manage", "report.read"],
  },
  {
    key: "LAGER",
    name: "Lager / Wareneingang",
    description: "Bucht Wareneingänge und Lagerbewegungen, zählt Inventuren, druckt Preisschilder, gibt Kundenaufträge aus",
    permissions: ["product.read", "price.read", "label.print", "inventory.read", "inventory.post", "inventory.reserve", "receiving.process", "stocktaking.count", "purchase.read", "customer.read", "order.read", "order.fulfill", "return.read", "return.customer", "return.supplier", "space.read"],
  },
  {
    key: "VERKAUF",
    name: "Verkauf / Kasse",
    description: "Berät Kunden, erstellt Angebote und Kundenaufträge, reserviert und gibt Ware aus, druckt Preisschilder",
    permissions: ["product.read", "price.read", "label.print", "inventory.read", "inventory.reserve", "customer.read", "customer.manage", "order.read", "order.manage", "order.fulfill", "return.read", "return.customer", "space.read", "pos.read", "pos.sell"],
  },
] as const;

export function permissionsForRoles(roleKeys: readonly string[]): Set<PermissionKey> {
  const result = new Set<PermissionKey>();
  for (const role of SYSTEM_ROLES) {
    if (roleKeys.includes(role.key)) role.permissions.forEach((p) => result.add(p));
  }
  return result;
}

/** Rollen, deren MFA-Pflicht nicht abgeschaltet werden kann. */
export const MFA_ALWAYS_REQUIRED_ROLES: readonly string[] = ["ADMIN"];
