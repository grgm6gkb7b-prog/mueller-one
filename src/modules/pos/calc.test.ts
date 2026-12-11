import { describe, expect, it } from "vitest";
import { checkPayments, fiskalyVatRate, orderOutstanding, posLineGross, processData, shiftReport, taxGroups, tseQrCode } from "./calc";

describe("Kasse: Rechenregeln", () => {
  it("rechnet Positionen brutto, Erstattungen negativ, und Steuer je Satz aus der Bruttosumme", () => {
    expect(posLineGross({ kind: "PRODUCT", quantity: "3", unitPrice: "4.99", taxRatePercent: "19" })).toBe("14.97");
    expect(posLineGross({ kind: "PRODUCT", quantity: "2", unitPrice: "10", discountPercent: "15", taxRatePercent: "19" })).toBe("17.00");
    expect(posLineGross({ kind: "RETURN_REFUND", quantity: "1", unitPrice: "9", taxRatePercent: "19" })).toBe("-9.00");
    expect(taxGroups([{ gross: "11.90", taxRatePercent: "19" }, { gross: "10.70", taxRatePercent: "7" }, { gross: "-5.95", taxRatePercent: "19.00" }])).toEqual([
      { ratePercent: "19.00", gross: "5.95", net: "5.00", tax: "0.95" },
      { ratePercent: "7.00", gross: "10.70", net: "10.00", tax: "0.70" },
    ]);
  });

  it("prüft Zahlungen: genaue Deckung, Rückgeld nur bar, Auszahlung negativ", () => {
    expect(checkPayments("17.50", [{ method: "CASH", amount: "17.50", tendered: "20" }])).toEqual({ ok: true, payments: [{ method: "CASH", amount: "17.50", tendered: "20.00" }], change: "2.50" });
    expect(checkPayments("100", [{ method: "CARD", amount: "60" }, { method: "CASH", amount: "40", tendered: "50" }])).toMatchObject({ ok: true, change: "10.00" });
    expect(checkPayments("17.50", [{ method: "CASH", amount: "10" }])).toMatchObject({ ok: false, message: expect.stringMatching(/nicht genau/) });
    expect(checkPayments("17.50", [{ method: "CASH", amount: "17.50", tendered: "10" }])).toMatchObject({ ok: false });
    expect(checkPayments("17.50", [{ method: "CARD", amount: "17.50", tendered: "20" }])).toMatchObject({ ok: false, message: expect.stringMatching(/nur bei Barzahlung/) });
    expect(checkPayments("17.50", [])).toMatchObject({ ok: false, message: "Bitte eine Zahlart wählen." });
    expect(checkPayments("-9.00", [{ method: "CASH", amount: "-9.00" }])).toMatchObject({ ok: true, change: "0.00" });
    expect(checkPayments("-9.00", [{ method: "CASH", amount: "9.00" }])).toMatchObject({ ok: false });
    expect(checkPayments("-9.00", [{ method: "CASH", amount: "-4.00" }, { method: "CARD", amount: "-5.00" }])).toMatchObject({ ok: false });
    expect(checkPayments("0", [])).toMatchObject({ ok: true, payments: [] });
    expect(checkPayments("0", [{ method: "CASH", amount: "1" }])).toMatchObject({ ok: false });
  });

  it("ermittelt den offenen Betrag eines Kundenauftrags je Steuersatz", () => {
    const lines = [
      { quantity: "10", delivered: "4", unitPrice: "10", discountPercent: "10", taxRatePercent: "19" },
      { quantity: "2", delivered: "0", unitPrice: "5", discountPercent: "0", taxRatePercent: "7" },
    ];
    expect(orderOutstanding("CONFIRMED", lines, [])).toMatchObject({ due: "100.00", paid: "0.00", open: "100.00" });
    expect(orderOutstanding("PARTIALLY_DELIVERED", lines, [{ taxRatePercent: "19", gross: "90" }]).groups).toEqual([
      { ratePercent: "19.00", due: "90.00", paid: "90.00", open: "0.00" },
      { ratePercent: "7.00", due: "10.00", paid: "0.00", open: "10.00" },
    ]);
    // Storno nach Vorkasse: nur der ausgegebene Teil ist geschuldet, der Rest wird zurückgezahlt
    expect(orderOutstanding("CLOSED", lines, [{ taxRatePercent: "19", gross: "90" }, { taxRatePercent: "7", gross: "10" }])).toMatchObject({ due: "36.00", paid: "100.00", open: "-64.00" });
  });

  it("baut die TSE-Prozessdaten nach DSFinV-K und die fiskaly-Steuerkennungen", () => {
    expect(processData("Beleg", [{ ratePercent: "19.00", gross: "75.33" }, { ratePercent: "7.00", gross: "7.99" }], [{ method: "CASH", amount: "10.00" }, { method: "CARD", amount: "73.32" }])).toBe("Beleg^75.33_7.99_0.00_0.00_0.00^10.00:Bar_73.32:Unbar");
    expect(processData("AVBelegabbruch", [], [])).toBe("AVBelegabbruch^0.00_0.00_0.00_0.00_0.00^");
    expect(processData("AVTransfer", [], [{ method: "CASH", amount: "-200.00" }])).toBe("AVTransfer^0.00_0.00_0.00_0.00_0.00^-200.00:Bar");
    expect(() => processData("Beleg", [{ ratePercent: "16", gross: "1" }], [])).toThrow(/16/);
    expect(fiskalyVatRate("19")).toBe("NORMAL");
    expect(fiskalyVatRate("7.00")).toBe("REDUCED_1");
    expect(fiskalyVatRate("0")).toBe("NULL");
  });

  it("erzeugt den QR-Code-Inhalt nur mit vollständiger Signatur", () => {
    const base = { clientSerial: "K1", processType: "Kassenbeleg-V1", processData: "Beleg^1.00_0.00_0.00_0.00_0.00^1.00:Bar", txNumber: 7, signatureCounter: 12, startAt: new Date("2026-12-11T10:00:00.123Z"), endAt: new Date("2026-12-11T10:01:00Z"), algorithm: "ecdsa-plain-SHA256", signature: "abc=", publicKey: "PK" };
    expect(tseQrCode(base)).toBe("V0;K1;Kassenbeleg-V1;Beleg^1.00_0.00_0.00_0.00_0.00^1.00:Bar;7;12;2026-12-11T10:00:00.000Z;2026-12-11T10:01:00.000Z;ecdsa-plain-SHA256;utcTime;abc=;PK");
    expect(tseQrCode({ ...base, signature: null })).toBeNull();
  });

  it("fasst eine Schicht zum X-/Z-Bon zusammen (Soll-Bargeld aus allen Barbewegungen)", () => {
    const r = shiftReport("150", [
      { kind: "SALE", status: "COMPLETED", totalGross: "20.00", tseFailed: false, lines: [{ kind: "PRODUCT", gross: "20.00", taxRatePercent: "19" }], payments: [{ method: "CASH", amount: "20.00" }] },
      { kind: "SALE", status: "COMPLETED", totalGross: "107.00", tseFailed: true, lines: [{ kind: "ORDER_PAYMENT", gross: "107.00", taxRatePercent: "7" }], payments: [{ method: "CARD", amount: "107.00" }] },
      { kind: "SALE", status: "COMPLETED", totalGross: "-9.00", tseFailed: false, lines: [{ kind: "RETURN_REFUND", gross: "-9.00", taxRatePercent: "19" }], payments: [{ method: "CASH", amount: "-9.00" }] },
      { kind: "SALE", status: "VOIDED", totalGross: "5.00", tseFailed: false, lines: [{ kind: "PRODUCT", gross: "5.00", taxRatePercent: "19" }], payments: [] },
      { kind: "CASH_IN", status: "COMPLETED", totalGross: "0", tseFailed: false, lines: [], payments: [{ method: "CASH", amount: "50.00" }] },
      { kind: "CASH_OUT", status: "COMPLETED", totalGross: "0", tseFailed: false, lines: [], payments: [{ method: "CASH", amount: "-100.00" }] },
    ]);
    expect(r).toMatchObject({ receipts: 3, voided: 1, open: 0, tseFailures: 1, salesGross: "118.00", byKind: { products: "20.00", orderPayments: "107.00", refunds: "-9.00" }, byMethod: { cash: "11.00", card: "107.00" }, cashIn: "50.00", cashOut: "100.00", expectedCash: "111.00" });
    expect(r.taxGroups).toEqual([{ ratePercent: "19.00", gross: "11.00", net: "9.24", tax: "1.76" }, { ratePercent: "7.00", gross: "107.00", net: "100.00", tax: "7.00" }]);
  });
});
