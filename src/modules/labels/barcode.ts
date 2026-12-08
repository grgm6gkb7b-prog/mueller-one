/**
 * EAN-13 / EAN-8 Strichcode-Kodierung (GS1 General Specifications, Abschnitt 5.2).
 * Liefert die Modulfolge als String aus "1" (Strich) und "0" (Lücke).
 */
const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
/** R-Code = invertierter L-Code; G-Code = gespiegelter R-Code */
const R = L.map((code) => [...code].map((b) => (b === "1" ? "0" : "1")).join(""));
const G = R.map((code) => [...code].reverse().join(""));
/** Paritätsmuster der linken Hälfte, bestimmt durch die erste Ziffer */
const PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

export const EAN_TABLES = { L, G, R, PARITY };

export function gtinCheckDigit(body: string): number {
  let sum = 0;
  for (let i = body.length - 1, pos = 0; i >= 0; i--, pos++) sum += Number(body[i]) * (pos % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10;
}

export function isValidGtin(code: string): boolean {
  return /^\d{8}$|^\d{12,14}$/.test(code) && gtinCheckDigit(code.slice(0, -1)) === Number(code.at(-1));
}

export function encodeEan13(code: string): string {
  if (!/^\d{13}$/.test(code) || !isValidGtin(code)) throw new Error(`Ungültige EAN-13: ${code}`);
  const digits = [...code].map(Number);
  const parity = PARITY[digits[0]];
  let bits = "101";
  for (let i = 1; i <= 6; i++) bits += (parity[i - 1] === "L" ? L : G)[digits[i]];
  bits += "01010";
  for (let i = 7; i <= 12; i++) bits += R[digits[i]];
  return bits + "101";
}

export function encodeEan8(code: string): string {
  if (!/^\d{8}$/.test(code) || !isValidGtin(code)) throw new Error(`Ungültige EAN-8: ${code}`);
  const digits = [...code].map(Number);
  let bits = "101";
  for (let i = 0; i < 4; i++) bits += L[digits[i]];
  bits += "01010";
  for (let i = 4; i < 8; i++) bits += R[digits[i]];
  return bits + "101";
}

/** Kodiert eine GTIN als EAN-13 (GTIN-12/UPC-A mit führender 0) oder EAN-8. null, wenn nicht druckbar. */
export function encodeGtin(code: string | null | undefined): { bits: string; text: string; kind: "EAN13" | "EAN8" } | null {
  if (!code || !isValidGtin(code)) return null;
  if (code.length === 8) return { bits: encodeEan8(code), text: code, kind: "EAN8" };
  if (code.length === 12) return { bits: encodeEan13("0" + code), text: "0" + code, kind: "EAN13" };
  if (code.length === 13) return { bits: encodeEan13(code), text: code, kind: "EAN13" };
  return null; // GTIN-14 ist für Regaletiketten nicht vorgesehen
}

/** Zerlegt die Modulfolge in Striche (Startmodul, Breite in Modulen). */
export function bitsToBars(bits: string): { start: number; width: number }[] {
  const bars: { start: number; width: number }[] = [];
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] !== "1") continue;
    const start = i;
    while (bits[i + 1] === "1") i++;
    bars.push({ start, width: i - start + 1 });
  }
  return bars;
}
