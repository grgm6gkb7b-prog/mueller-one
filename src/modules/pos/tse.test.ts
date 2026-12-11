import { describe, expect, it } from "vitest";
import { fiskalyTse } from "./tse";

/** fiskaly-Adapter gegen eine nachgebildete API (kein Netzwerk) */
function fakeFiskaly() {
  const calls: { url: string; method: string; body: unknown; auth: string | null }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    const body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, method: init.method ?? "GET", body, auth: (init.headers as Record<string, string>).Authorization ?? null });
    if (url.endsWith("/auth")) return new Response(JSON.stringify({ access_token: "tok", access_token_expires_in: 600 }), { status: 200 });
    if (url.includes("tx_revision=1")) return new Response(JSON.stringify({ number: 41, time_start: 1765440000, state: "ACTIVE" }), { status: 200 });
    return new Response(JSON.stringify({ number: 41, time_start: 1765440000, time_end: 1765440030, tss_serial_number: "TSS-SERIAL", client_serial_number: "K1-SERIAL", signature: { value: "SIG==", counter: 99, algorithm: "ecdsa-plain-SHA256", public_key: "PUB" } }), { status: 200 });
  }) as unknown as typeof fetch;
  return { calls, fetchFn };
}

const config = { baseUrl: "https://tse.example/api/v2", apiKey: "k", apiSecret: "s", tssId: "tss-1" };

describe("TSE: fiskaly SIGN DE", () => {
  it("startet und beendet eine Transaktion und liefert die Signaturdaten", async () => {
    const { calls, fetchFn } = fakeFiskaly();
    const tse = fiskalyTse(config, fetchFn);
    const s = await tse.start({ organizationId: "o", clientId: "client-1", txId: "tx-1" });
    expect(s).toEqual({ txNumber: 41, startAt: new Date(1765440000 * 1000) });
    const f = await tse.finish({ organizationId: "o", clientId: "client-1", txId: "tx-1", receiptType: "RECEIPT", processType: "Kassenbeleg-V1", processData: "x", vat: [{ ratePercent: "19.00", gross: "11.90" }, { ratePercent: "7.00", gross: "1.07" }], payments: [{ method: "CASH", amount: "5.00" }, { method: "CARD", amount: "7.97" }] });
    expect(f).toMatchObject({ txNumber: 41, signatureCounter: 99, signature: "SIG==", serial: "TSS-SERIAL", clientSerial: "K1-SERIAL", endAt: new Date(1765440030 * 1000) });
    expect(calls.filter((c) => c.url.endsWith("/auth"))).toHaveLength(1);
    expect(calls[1]).toMatchObject({ method: "PUT", url: "https://tse.example/api/v2/tss/tss-1/tx/tx-1?tx_revision=1", body: { state: "ACTIVE", client_id: "client-1" }, auth: "Bearer tok" });
    expect(calls[2].body).toEqual({
      state: "FINISHED",
      client_id: "client-1",
      schema: { standard_v1: { receipt: { receipt_type: "RECEIPT", amounts_per_vat_rate: [{ vat_rate: "NORMAL", amount: "11.90" }, { vat_rate: "REDUCED_1", amount: "1.07" }], amounts_per_payment_type: [{ payment_type: "CASH", amount: "5.00", currency_code: "EUR" }, { payment_type: "NON_CASH", amount: "7.97", currency_code: "EUR" }] } } },
    });
  });

  it("bricht einen Vorgang als CANCELLED ab und meldet HTTP-Fehler verständlich", async () => {
    const { calls, fetchFn } = fakeFiskaly();
    await fiskalyTse(config, fetchFn).finish({ organizationId: "o", clientId: "c", txId: "t", receiptType: "ABORT", processType: "Kassenbeleg-V1", processData: "", vat: [], payments: [] });
    expect(calls[1].body).toMatchObject({ state: "CANCELLED", schema: { standard_v1: { receipt: { receipt_type: "CANCELLATION" } } } });
    const failing = (async () => new Response("down", { status: 503 })) as unknown as typeof fetch;
    await expect(fiskalyTse(config, failing).start({ organizationId: "o", clientId: "c", txId: "t" })).rejects.toThrow(/TSE-Anmeldung fehlgeschlagen \(HTTP 503\)/);
  });
});
