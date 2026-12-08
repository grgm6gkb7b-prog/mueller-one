import { describe, expect, it } from "vitest";
import { calculateGtinCheckDigit, classifyBarcode, detectGtinType, isRestrictedCirculationGtin, isValidGtin, normalizeBarcode } from "./gtin";

describe("GTIN-Prüfung", () => {
  it("erkennt gültige GTIN-13 (EAN-13)", () => {
    expect(isValidGtin("4006381333931")).toBe(true);
    expect(detectGtinType("4006381333931")).toBe("GTIN_13");
  });

  it("lehnt falsche Prüfziffern ab", () => {
    expect(isValidGtin("4006381333932")).toBe(false);
  });

  it("prüft GTIN-8, GTIN-12 und GTIN-14", () => {
    expect(isValidGtin("96385074")).toBe(true);
    expect(isValidGtin("036000291452")).toBe(true);
    expect(isValidGtin("10012345678902")).toBe(true);
  });

  it("lehnt falsche Längen und Nicht-Ziffern ab", () => {
    expect(isValidGtin("12345")).toBe(false);
    expect(isValidGtin("400638133393A")).toBe(false);
    expect(isValidGtin("")).toBe(false);
  });

  it("entfernt Leerzeichen und Bindestriche aus Scanner-/Excel-Eingaben", () => {
    expect(normalizeBarcode(" 4006381 333931 ")).toBe("4006381333931");
    expect(isValidGtin("4006-381-333931")).toBe(true);
  });

  it("berechnet Prüfziffern nach GS1-Modulo-10", () => {
    expect(calculateGtinCheckDigit("400638133393")).toBe(1);
    expect(calculateGtinCheckDigit("9638507")).toBe(4);
  });

  it("klassifiziert Instore-Codes (Präfix 2) als intern und ungültige Codes als OTHER", () => {
    const body = "290000000001";
    const code = body + calculateGtinCheckDigit(body);
    expect(isRestrictedCirculationGtin(code)).toBe(true);
    expect(classifyBarcode(code)).toBe("INTERNAL");
    expect(classifyBarcode("4006381333931")).toBe("GTIN_13");
    expect(classifyBarcode("ABC-123")).toBe("OTHER");
  });
});
