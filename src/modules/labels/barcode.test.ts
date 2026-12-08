import { describe, expect, it } from "vitest";
import { bitsToBars, EAN_TABLES, encodeEan13, encodeEan8, encodeGtin, isValidGtin } from "./barcode";

/** Unabhängige Rückübersetzung zur Prüfung der Kodierung */
function decodeEan13(bits: string): string {
  expect(bits).toHaveLength(95);
  expect(bits.slice(0, 3)).toBe("101");
  expect(bits.slice(45, 50)).toBe("01010");
  expect(bits.slice(92)).toBe("101");
  let parity = "";
  let left = "";
  for (let i = 0; i < 6; i++) {
    const chunk = bits.slice(3 + i * 7, 10 + i * 7);
    const l = EAN_TABLES.L.indexOf(chunk);
    const g = EAN_TABLES.G.indexOf(chunk);
    parity += l >= 0 ? "L" : "G";
    left += String(l >= 0 ? l : g);
  }
  let right = "";
  for (let i = 0; i < 6; i++) right += String(EAN_TABLES.R.indexOf(bits.slice(50 + i * 7, 57 + i * 7)));
  return String(EAN_TABLES.PARITY.indexOf(parity)) + left + right;
}

describe("EAN-Strichcodes", () => {
  it("kodiert EAN-13 umkehrbar und mit korrekter Struktur", () => {
    for (const code of ["4006381333931", "2900000000018", "9783161484100"]) {
      expect(isValidGtin(code)).toBe(true);
      expect(decodeEan13(encodeEan13(code))).toBe(code);
    }
  });

  it("verwendet den bekannten Code für die Ziffer 0 links (L-Code 0001101)", () => {
    expect(encodeEan13("0000000000000").slice(3, 10)).toBe("0001101");
    expect(EAN_TABLES.G[0]).toBe("0100111");
    expect(EAN_TABLES.R[0]).toBe("1110010");
  });

  it("G-Codes sind die gespiegelten R-Codes", () => {
    EAN_TABLES.G.forEach((g, i) => expect(g).toBe([...EAN_TABLES.R[i]].reverse().join("")));
  });

  it("kodiert EAN-8 mit 67 Modulen", () => {
    const bits = encodeEan8("96385074");
    expect(bits).toHaveLength(67);
    expect(bits.slice(31, 36)).toBe("01010");
  });

  it("lehnt falsche Prüfziffern ab und behandelt GTIN-12 als EAN-13", () => {
    expect(() => encodeEan13("4006381333932")).toThrow();
    expect(encodeGtin("4006381333932")).toBeNull();
    expect(encodeGtin("036000291452")?.text).toBe("0036000291452");
    expect(encodeGtin(null)).toBeNull();
  });

  it("fasst Module zu Strichen zusammen", () => {
    expect(bitsToBars("1011001")).toEqual([{ start: 0, width: 1 }, { start: 2, width: 2 }, { start: 6, width: 1 }]);
  });
});
