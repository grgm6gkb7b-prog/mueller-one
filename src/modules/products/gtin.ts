/**
 * GTIN-/EAN-Prüfung nach GS1 (Modulo-10-Prüfziffer).
 * Unterstützt GTIN-8, GTIN-12 (UPC-A), GTIN-13 (EAN-13) und GTIN-14.
 */
export type GtinType = "GTIN_8" | "GTIN_12" | "GTIN_13" | "GTIN_14";

const LENGTH_TO_TYPE: Record<number, GtinType> = { 8: "GTIN_8", 12: "GTIN_12", 13: "GTIN_13", 14: "GTIN_14" };

/**
 * Entfernt Leerzeichen; Bindestriche nur bei rein numerischen Codes (z. B. "4006-381-333931"
 * aus Excel-Listen). Bei alphanumerischen Hauscodes bleiben Bindestriche erhalten.
 */
export function normalizeBarcode(value: string): string {
  const compact = value.replace(/\s/g, "");
  return /^[\d-]+$/.test(compact) ? compact.replace(/-/g, "") : compact;
}

export function calculateGtinCheckDigit(bodyWithoutCheckDigit: string): number {
  let sum = 0;
  // Von rechts: Gewichtung 3, 1, 3, 1, ...
  for (let i = bodyWithoutCheckDigit.length - 1, pos = 0; i >= 0; i--, pos++) {
    const digit = bodyWithoutCheckDigit.charCodeAt(i) - 48;
    sum += digit * (pos % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

export function detectGtinType(code: string): GtinType | null {
  if (!/^\d+$/.test(code)) return null;
  return LENGTH_TO_TYPE[code.length] ?? null;
}

export function isValidGtin(raw: string): boolean {
  const code = normalizeBarcode(raw);
  if (!detectGtinType(code)) return false;
  const body = code.slice(0, -1);
  const check = code.charCodeAt(code.length - 1) - 48;
  return calculateGtinCheckDigit(body) === check;
}

/**
 * GTINs mit Präfix 20–29 (GTIN-13) sind für den internen Gebrauch reserviert (Instore-Codes),
 * z. B. für Gewichts- oder Meterware. Sie dürfen nicht an Lieferanten übermittelt werden.
 */
export function isRestrictedCirculationGtin(raw: string): boolean {
  const code = normalizeBarcode(raw);
  return code.length === 13 && code[0] === "2";
}

/** Barcode-Typ für die Speicherung bestimmen. Ungültige Prüfziffern ergeben "OTHER". */
export function classifyBarcode(raw: string): "GTIN_8" | "GTIN_12" | "GTIN_13" | "GTIN_14" | "INTERNAL" | "OTHER" {
  const code = normalizeBarcode(raw);
  if (isValidGtin(code)) {
    return isRestrictedCirculationGtin(code) ? "INTERNAL" : (detectGtinType(code) as GtinType);
  }
  return "OTHER";
}
