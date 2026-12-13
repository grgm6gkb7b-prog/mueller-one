import { createHmac } from "node:crypto";
import { db } from "@/server/db";
import { nextNumber } from "@/modules/inventory/numbers";
import { fiskalyVatRate } from "./calc";

/**
 * Technische Sicherheitseinrichtung (TSE) nach § 146a AO / KassenSichV.
 *
 * Jeder Kassenvorgang wird beim Anlegen des Bons in der TSE gestartet und beim Abschluss bzw.
 * Abbruch beendet; die TSE liefert Transaktionsnummer, Signaturzähler und Signatur, die auf dem Bon
 * stehen. Zwei Umsetzungen:
 *
 * - `SIMULATION` (Standard, Entwicklung/Test/Schulung): signiert lokal per HMAC. Belege sind als
 *   „TSE-Simulation – kein gültiger Kassenbeleg“ gekennzeichnet und dürfen im Laden nicht verwendet werden.
 * - `FISKALY` (Cloud-TSE fiskaly SIGN DE, API v2): aktiv mit `TSE_PROVIDER=fiskaly` sowie
 *   `FISKALY_API_KEY`, `FISKALY_API_SECRET` und `FISKALY_TSS_ID`. Die TSS muss initialisiert und jede
 *   Kasse als Client angelegt sein (Client-ID = `tseClientId` der Kasse).
 *
 * Fällt die TSE aus, wird trotzdem kassiert; der Bon vermerkt den Ausfall (Pflicht nach AEAO zu § 146a).
 */

export type TseMode = "SIMULATION" | "FISKALY";
export type TseStartResult = { txNumber: number | null; startAt: Date };
export type TseFinishInput = {
  organizationId: string;
  clientId: string;
  txId: string;
  /** RECEIPT (Verkauf), TRANSFER (Einlage/Entnahme), OTHER (Kassendifferenz) oder Abbruch */
  receiptType: "RECEIPT" | "TRANSFER" | "OTHER" | "ABORT";
  processType: string;
  processData: string;
  vat: { ratePercent: string; gross: string }[];
  payments: { method: "CASH" | "CARD"; amount: string }[];
};
export type TseFinishResult = {
  txNumber: number;
  signatureCounter: number;
  signature: string;
  algorithm: string;
  publicKey: string | null;
  serial: string;
  clientSerial: string;
  startAt: Date;
  endAt: Date;
};

export interface Tse {
  mode: TseMode;
  start(input: { organizationId: string; clientId: string; txId: string }): Promise<TseStartResult>;
  finish(input: TseFinishInput): Promise<TseFinishResult>;
}

// ─── Simulation ─────────────────────────────────────────────

const simSecret = () => process.env.TSE_SIMULATION_SECRET || process.env.BETTER_AUTH_SECRET || "mueller-one-tse-simulation";

export function simulatedTse(clock: () => Date = () => new Date()): Tse {
  return {
    mode: "SIMULATION",
    async start({ organizationId }) {
      const txNumber = await db.$transaction((tx) => nextNumber(tx, organizationId, "TSE-SIM-TX"));
      return { txNumber, startAt: clock() };
    },
    async finish(input) {
      const r = await db.posReceipt.findFirst({ where: { tseTxId: input.txId, organizationId: input.organizationId }, select: { tseTxNumber: true, tseStartAt: true } });
      const counter = await db.$transaction((tx) => nextNumber(tx, input.organizationId, "TSE-SIM-SIG"));
      const endAt = clock();
      const startAt = r?.tseStartAt ?? endAt;
      const txNumber = r?.tseTxNumber ?? 0;
      const signature = createHmac("sha256", simSecret())
        .update([txNumber, counter, startAt.toISOString(), endAt.toISOString(), input.processType, input.processData].join("|"))
        .digest("base64");
      return {
        txNumber,
        signatureCounter: counter,
        signature,
        algorithm: "SIMULATION-HMAC-SHA256",
        publicKey: null,
        serial: `SIMULATION-${input.organizationId.slice(0, 8)}`,
        clientSerial: input.clientId,
        startAt,
        endAt,
      };
    },
  };
}

// ─── fiskaly SIGN DE (Cloud-TSE) ───────────────────────────

type FiskalyConfig = { baseUrl: string; apiKey: string; apiSecret: string; tssId: string };
type FetchFn = typeof fetch;

type FiskalyTx = {
  number: number;
  time_start: number;
  time_end?: number;
  tss_serial_number?: string;
  client_serial_number?: string;
  signature?: { value: string; counter: number; algorithm: string; public_key?: string };
};

export class TseError extends Error {}

export function fiskalyTse(config: FiskalyConfig, fetchFn: FetchFn = fetch): Tse {
  let token: { value: string; expiresAt: number } | null = null;

  async function auth(): Promise<string> {
    if (token && token.expiresAt > Date.now() + 30_000) return token.value;
    const res = await fetchFn(`${config.baseUrl}/auth`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ api_key: config.apiKey, api_secret: config.apiSecret }) });
    if (!res.ok) throw new TseError(`TSE-Anmeldung fehlgeschlagen (HTTP ${res.status}).`);
    const body = (await res.json()) as { access_token: string; access_token_expires_in?: number };
    token = { value: body.access_token, expiresAt: Date.now() + (body.access_token_expires_in ?? 300) * 1000 };
    return token.value;
  }

  async function upsert(txId: string, revision: number, body: unknown): Promise<FiskalyTx> {
    const url = `${config.baseUrl}/tss/${encodeURIComponent(config.tssId)}/tx/${encodeURIComponent(txId)}?tx_revision=${revision}`;
    const res = await fetchFn(url, { method: "PUT", headers: { "Content-Type": "application/json", Authorization: `Bearer ${await auth()}` }, body: JSON.stringify(body) });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new TseError(`TSE-Transaktion fehlgeschlagen (HTTP ${res.status})${text ? `: ${text.slice(0, 200)}` : ""}`);
    }
    return (await res.json()) as FiskalyTx;
  }

  return {
    mode: "FISKALY",
    async start({ clientId, txId }) {
      const tx = await upsert(txId, 1, { state: "ACTIVE", client_id: clientId });
      return { txNumber: tx.number ?? null, startAt: new Date(tx.time_start * 1000) };
    },
    async finish(input) {
      const receiptType = input.receiptType === "ABORT" ? "CANCELLATION" : input.receiptType;
      const tx = await upsert(input.txId, 2, {
        state: input.receiptType === "ABORT" ? "CANCELLED" : "FINISHED",
        client_id: input.clientId,
        schema: {
          standard_v1: {
            receipt: {
              receipt_type: receiptType,
              amounts_per_vat_rate: input.vat.map((v) => ({ vat_rate: fiskalyVatRate(v.ratePercent), amount: v.gross })),
              amounts_per_payment_type: input.payments.map((p) => ({ payment_type: p.method === "CASH" ? "CASH" : "NON_CASH", amount: p.amount, currency_code: "EUR" })),
            },
          },
        },
      });
      if (!tx.signature) throw new TseError("Die TSE hat keine Signatur geliefert.");
      return {
        txNumber: tx.number,
        signatureCounter: tx.signature.counter,
        signature: tx.signature.value,
        algorithm: tx.signature.algorithm,
        publicKey: tx.signature.public_key ?? null,
        serial: tx.tss_serial_number ?? config.tssId,
        clientSerial: tx.client_serial_number ?? input.clientId,
        startAt: new Date(tx.time_start * 1000),
        endAt: new Date((tx.time_end ?? tx.time_start) * 1000),
      };
    },
  };
}

// ─── Auswahl ────────────────────────────────────────────────

let override: Tse | null = null;

/** Nur für Tests: TSE ersetzen (z. B. Ausfall simulieren). `null` stellt die Konfiguration wieder her. */
export function setTseForTests(tse: Tse | null) {
  override = tse;
}

export function currentTse(): Tse {
  if (override) return override;
  if ((process.env.TSE_PROVIDER ?? "simulation").toLowerCase() === "fiskaly") {
    const { FISKALY_API_KEY: apiKey, FISKALY_API_SECRET: apiSecret, FISKALY_TSS_ID: tssId } = process.env;
    if (!apiKey || !apiSecret || !tssId) throw new TseError("TSE_PROVIDER=fiskaly, aber FISKALY_API_KEY, FISKALY_API_SECRET oder FISKALY_TSS_ID fehlt.");
    return fiskalyTse({ baseUrl: process.env.FISKALY_BASE_URL ?? "https://kassensichv-middleware.fiskaly.com/api/v2", apiKey, apiSecret, tssId });
  }
  return simulatedTse();
}
