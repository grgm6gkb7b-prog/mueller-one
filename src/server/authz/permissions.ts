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
  "price.read": { module: "pricing", description: "Preise, Kalkulation und Preishistorie einsehen" },
  "price.manage": { module: "pricing", description: "Preisänderungen beantragen, Kalkulation und Einkaufskonditionen pflegen" },
  "price.approve": { module: "pricing", description: "Preisänderungen freigeben oder ablehnen (Vier-Augen-Prinzip)" },
  "price.settings": { module: "pricing", description: "Preisregeln, Freigabeschwellen und Kassenübergabe verwalten" },
  "label.print": { module: "labels", description: "Druckaufträge für Etiketten anlegen, drucken und bestätigen" },
  "label.design": { module: "labels", description: "Etikettenvorlagen gestalten" },
  "admin.users": { module: "administration", description: "Benutzer und Rollen einsehen" },
} as const;

export type PermissionKey = keyof typeof PERMISSIONS;

export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as PermissionKey[];

export type RoleDefinition = {
  key: string;
  name: string;
  description: string;
  permissions: readonly PermissionKey[];
};

/** Systemrollen eines Baumarkts. Rollen sind je Organisation angelegt. */
export const SYSTEM_ROLES: readonly RoleDefinition[] = [
  {
    key: "ADMIN",
    name: "Administration",
    description: "Vollzugriff inkl. Benutzerverwaltung",
    permissions: ALL_PERMISSIONS,
  },
  {
    key: "MARKTLEITUNG",
    name: "Marktleitung",
    description: "Fachlicher Vollzugriff auf Artikel, ohne Systemadministration",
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
      "price.read",
      "label.print",
      "label.design",
    ],
  },
  {
    key: "EINKAUF",
    name: "Einkauf",
    description: "Sieht Artikel und Lieferanten, pflegt Einkaufsdaten und kalkuliert Preise",
    permissions: ["product.read", "product.update", "product.export", "product.history", "supplier.read", "price.read", "price.manage"],
  },
  {
    key: "LAGER",
    name: "Lager / Wareneingang",
    description: "Liest Artikel (z. B. per Scan), druckt Preisschilder und bestätigt die Preisauszeichnung",
    permissions: ["product.read", "price.read", "label.print"],
  },
  {
    key: "VERKAUF",
    name: "Verkauf / Kasse",
    description: "Liest Artikel und Preise für Beratung und Auskunft, druckt Preisschilder",
    permissions: ["product.read", "price.read", "label.print"],
  },
] as const;

export function permissionsForRoles(roleKeys: readonly string[]): Set<PermissionKey> {
  const result = new Set<PermissionKey>();
  for (const role of SYSTEM_ROLES) {
    if (roleKeys.includes(role.key)) role.permissions.forEach((p) => result.add(p));
  }
  return result;
}
