/**
 * Importfelder für Artikel und automatische Spaltenzuordnung.
 * Referenzen werden über fachliche Codes importiert (Warengruppennummer, Steuerschlüssel,
 * Einheitenkürzel, Lieferantennummer), nicht über interne IDs.
 */
export type ImportField = {
  key: string;
  label: string;
  required?: boolean;
  /** Bekannte Spaltenüberschriften (klein geschrieben, ohne Sonderzeichen) */
  synonyms: string[];
};

export const PRODUCT_IMPORT_FIELDS: ImportField[] = [
  { key: "articleNumber", label: "Artikelnummer", required: true, synonyms: ["artikelnummer", "artikelnr", "artnr", "artikel", "sku", "internenummer"] },
  { key: "name", label: "Artikelbezeichnung", required: true, synonyms: ["artikelbezeichnung", "bezeichnung", "name", "artikelname", "text"] },
  { key: "gtin", label: "GTIN/EAN", synonyms: ["gtin", "ean", "eancode", "barcode", "gtinean", "ean13"] },
  { key: "additionalBarcodes", label: "Weitere Barcodes (mit ; getrennt)", synonyms: ["weiterebarcodes", "zusatzbarcodes", "weitereean"] },
  { key: "shortDescription", label: "Kurzbeschreibung", synonyms: ["kurzbeschreibung", "kurztext"] },
  { key: "longDescription", label: "Langbeschreibung", synonyms: ["langbeschreibung", "langtext", "beschreibung"] },
  { key: "brand", label: "Marke", synonyms: ["marke", "brand"] },
  { key: "manufacturer", label: "Hersteller", synonyms: ["hersteller", "manufacturer"] },
  { key: "manufacturerArticleNumber", label: "Herstellerartikelnummer", synonyms: ["herstellerartikelnummer", "herstellerartnr", "hanr", "mpn"] },
  { key: "categoryCode", label: "Warengruppe (Nummer)", synonyms: ["warengruppe", "wg", "warengruppennummer", "wgnr", "kategorie"] },
  { key: "taxCodeKey", label: "Steuerschlüssel", synonyms: ["steuerschlussel", "steuerschluessel", "mwst", "steuer", "ust", "steuerkennzeichen"] },
  { key: "baseUnitCode", label: "Basiseinheit (Kürzel)", synonyms: ["basiseinheit", "einheit", "me", "mengeneinheit"] },
  { key: "salesUnitCode", label: "Verkaufseinheit (Kürzel)", synonyms: ["verkaufseinheit", "vke"] },
  { key: "purchaseUnitCode", label: "Einkaufseinheit (Kürzel)", synonyms: ["einkaufseinheit", "eke"] },
  { key: "purchaseUnitFactor", label: "Umrechnungsfaktor Einkauf", synonyms: ["umrechnungsfaktor", "faktor", "inhalteinkaufseinheit"] },
  { key: "packagingQuantity", label: "Verpackungseinheit (Menge)", synonyms: ["verpackungseinheit", "ve", "inhalt", "packungsinhalt"] },
  { key: "status", label: "Status", synonyms: ["status", "sortimentsstatus"] },
  { key: "assortmentType", label: "Sortimentsart", synonyms: ["sortimentsart", "sortiment"] },
  { key: "season", label: "Saisonkennzeichen", synonyms: ["saison", "saisonkennzeichen"] },
  { key: "minStock", label: "Mindestbestand", synonyms: ["mindestbestand", "minbestand", "meldebestand"] },
  { key: "safetyStock", label: "Sicherheitsbestand", synonyms: ["sicherheitsbestand"] },
  { key: "targetStock", label: "Zielbestand", synonyms: ["zielbestand", "maxbestand", "hochstbestand", "hoechstbestand"] },
  { key: "replenishmentDays", label: "Wiederbeschaffungszeit (Tage)", synonyms: ["wiederbeschaffungszeit", "wbz", "lieferzeit"] },
  { key: "defaultLocation", label: "Lagerplatz", synonyms: ["lagerplatz", "platz", "regalplatz"] },
  { key: "supplierNumber", label: "Lieferantennummer", synonyms: ["lieferantennummer", "lieferantnr", "liefnr", "lieferant"] },
  { key: "supplierArticleNumber", label: "Lieferantenartikelnummer", synonyms: ["lieferantenartikelnummer", "liefartnr", "bestellnummer"] },
  { key: "listPurchasePrice", label: "Listen-EK (netto)", synonyms: ["listenek", "ek", "einkaufspreis", "ekpreis", "listeneinkaufspreis"] },
];

export type ImportMapping = Record<string, string>;

export function normalizeHeader(h: string): string {
  return h
    .toLowerCase()
    .replace(/ä/g, "a")
    .replace(/ö/g, "o")
    .replace(/ü/g, "u")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]/g, "");
}

/** Schlägt eine Zuordnung Zielfeld → Spaltenüberschrift anhand bekannter Bezeichnungen vor. */
export function suggestMapping(headers: string[]): ImportMapping {
  const mapping: ImportMapping = {};
  const used = new Set<string>();
  for (const field of PRODUCT_IMPORT_FIELDS) {
    const candidates = [normalizeHeader(field.label), ...field.synonyms];
    const hit = headers.find((h) => !used.has(h) && candidates.includes(normalizeHeader(h)));
    if (hit) {
      mapping[field.key] = hit;
      used.add(hit);
    }
  }
  return mapping;
}

export const STATUS_IMPORT_VALUES: Record<string, string> = {
  inanlage: "DRAFT",
  draft: "DRAFT",
  entwurf: "DRAFT",
  aktiv: "ACTIVE",
  active: "ACTIVE",
  gelistet: "ACTIVE",
  auslauf: "PHASE_OUT",
  auslaufartikel: "PHASE_OUT",
  phaseout: "PHASE_OUT",
  gesperrt: "BLOCKED",
  blocked: "BLOCKED",
  ausgelistet: "DELISTED",
  delisted: "DELISTED",
};

export const ASSORTMENT_IMPORT_VALUES: Record<string, string> = {
  kernsortiment: "CORE",
  kern: "CORE",
  core: "CORE",
  erganzungssortiment: "SUPPLEMENTARY",
  erganzung: "SUPPLEMENTARY",
  supplementary: "SUPPLEMENTARY",
  saisonsortiment: "SEASONAL",
  saison: "SEASONAL",
  seasonal: "SEASONAL",
  sonderbeschaffung: "SPECIAL_ORDER",
  bestellartikel: "SPECIAL_ORDER",
  specialorder: "SPECIAL_ORDER",
};
