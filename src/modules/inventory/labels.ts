/**
 * Anzeigetexte der Bestandsführung (ohne Serverabhängigkeiten, auch in Client-Komponenten nutzbar).
 */
export const BUCKETS = ["UNRESTRICTED", "RESERVED", "BLOCKED", "DAMAGED"] as const;
export type Bucket = (typeof BUCKETS)[number];

export const BUCKET_LABELS: Record<Bucket, string> = {
  UNRESTRICTED: "frei verfügbar",
  RESERVED: "reserviert",
  BLOCKED: "gesperrt",
  DAMAGED: "beschädigt",
};

export const POSTING_TYPES = [
  "OPENING_BALANCE",
  "GOODS_RECEIPT",
  "SALE",
  "CUSTOMER_RETURN",
  "SUPPLIER_RETURN",
  "TRANSFER",
  "WRITE_OFF",
  "BREAKAGE",
  "THEFT",
  "INVENTORY_ADJUSTMENT",
  "RESERVATION",
  "RESERVATION_RELEASE",
  "STATUS_CHANGE",
  "PACK_CONVERSION",
  "DISPLAY_BREAKDOWN",
  "REVERSAL",
] as const;
export type PostingType = (typeof POSTING_TYPES)[number];

export const POSTING_TYPE_LABELS: Record<PostingType, string> = {
  OPENING_BALANCE: "Anfangsbestand",
  GOODS_RECEIPT: "Wareneingang",
  SALE: "Warenverkauf / Ausgabe",
  CUSTOMER_RETURN: "Kundenretoure",
  SUPPLIER_RETURN: "Lieferantenretoure",
  TRANSFER: "Umlagerung",
  WRITE_OFF: "Abschrift",
  BREAKAGE: "Bruch",
  THEFT: "Diebstahl / Schwund",
  INVENTORY_ADJUSTMENT: "Inventurkorrektur",
  RESERVATION: "Reservierung",
  RESERVATION_RELEASE: "Freigabe einer Reservierung",
  STATUS_CHANGE: "Umbuchung Bestandsart",
  PACK_CONVERSION: "Gebindeumwandlung",
  DISPLAY_BREAKDOWN: "Display-Auflösung",
  REVERSAL: "Storno",
};

/** Buchungsarten, die manuell erfasst werden können (die übrigen entstehen aus Belegen) */
export const MANUAL_POSTING_TYPES = [
  "SALE",
  "CUSTOMER_RETURN",
  "SUPPLIER_RETURN",
  "TRANSFER",
  "WRITE_OFF",
  "BREAKAGE",
  "THEFT",
  "STATUS_CHANGE",
  "PACK_CONVERSION",
  "DISPLAY_BREAKDOWN",
  "OPENING_BALANCE",
] as const;
export type ManualPostingType = (typeof MANUAL_POSTING_TYPES)[number];

export const MANUAL_POSTING_HINTS: Record<ManualPostingType, string> = {
  SALE: "Ware verlässt den Markt (z. B. Verkauf ohne Kassenanbindung, Materialentnahme).",
  CUSTOMER_RETURN: "Kunde bringt Ware zurück. Beschädigte Ware als „beschädigt“ einbuchen.",
  SUPPLIER_RETURN: "Ware geht an den Lieferanten zurück.",
  TRANSFER: "Ware wechselt den Lagerplatz, z. B. vom Außenlager auf die Verkaufsfläche.",
  WRITE_OFF: "Ware wird ausgebucht, z. B. abgelaufen oder unverkäuflich. Grund angeben.",
  BREAKAGE: "Ware ist zu Bruch gegangen. Grund angeben.",
  THEFT: "Ware fehlt durch Diebstahl oder Schwund. Grund angeben.",
  STATUS_CHANGE: "Ware sperren, entsperren oder als beschädigt kennzeichnen. Der Buchbestand bleibt gleich.",
  PACK_CONVERSION: "Gebinde wird umgepackt, z. B. 1 Karton (Artikel A) in 12 Einzelstücke (Artikel B).",
  DISPLAY_BREAKDOWN: "Ein Verkaufsdisplay wird in seine Einzelartikel aufgelöst.",
  OPENING_BALANCE: "Anfangsbestand bei der Datenübernahme. Danach Bestände nur noch über Belege ändern.",
};

/** Buchungsarten, bei denen ein Grund Pflicht ist */
export const REASON_REQUIRED: readonly PostingType[] = ["WRITE_OFF", "BREAKAGE", "THEFT", "STATUS_CHANGE", "REVERSAL"];

export const NEGATIVE_POLICY_LABELS = {
  ALLOW: "Erlauben",
  WARN: "Erlauben mit Warnung",
  BLOCK: "Verhindern",
} as const;

export const RECEIPT_LABEL_MODE_LABELS = {
  NONE: "Keine automatischen Preisschilder",
  NEW_ITEMS: "Nur für Artikel, die zum ersten Mal eingehen",
  ALL: "Für alle eingebuchten Artikel",
} as const;

export const RESERVATION_STATUS_LABELS = {
  ACTIVE: "aktiv",
  RELEASED: "aufgelöst",
  CONSUMED: "ausgegeben",
  EXPIRED: "abgelaufen",
} as const;

export const RECEIPT_STATUS_LABELS = { DRAFT: "In Erfassung", POSTED: "Gebucht", CANCELLED: "Verworfen / storniert" } as const;
export const RECEIPT_STATUS_VARIANT = { DRAFT: "warning", POSTED: "success", CANCELLED: "outline" } as const;

export const DIFFERENCE_KIND_LABELS = {
  OVER: "Überlieferung",
  UNDER: "Unterlieferung",
  DAMAGED: "Beschädigt",
  UNEXPECTED: "Falschlieferung / nicht erwartet",
  REJECTED: "Zurückgewiesen",
  NO_LABEL: "Kein Preisschild (kein gültiger Preis)",
} as const;

export const SESSION_STATUS_LABELS = { COUNTING: "Zählung läuft", POSTED: "Gebucht", CANCELLED: "Abgebrochen" } as const;
export const SESSION_STATUS_VARIANT = { COUNTING: "warning", POSTED: "success", CANCELLED: "outline" } as const;
export const INVENTORY_KIND_LABELS = { FULL: "Stichtagsinventur (ganzes Lager)", PARTIAL: "Teilinventur (Lagerplätze / Warengruppe)" } as const;

/** Menge deutsch formatiert, z. B. "1.234,5" */
export function fmtQty(v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === "") return "–";
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return String(v);
  return n.toLocaleString("de-DE", { maximumFractionDigits: 3 });
}

/** Geldbetrag deutsch formatiert */
export function fmtEuro(v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === "") return "–";
  return Number(v).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
}

/** Menge mit Einheit, "–" wenn unbekannt */
export const qtyText = (v: string | null, unit: string) => (v === null ? "–" : `${fmtQty(v)} ${unit}`);
