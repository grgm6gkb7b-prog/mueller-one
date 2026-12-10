import type { Prisma } from "@/generated/prisma/client";

type Tx = Prisma.TransactionClient;

/**
 * Vergibt die nächste Nummer eines Nummernkreises atomar und lückenarm (innerhalb der Transaktion
 * des Belegs: wird sie zurückgerollt, wird auch die Nummer nicht verbraucht).
 */
export async function nextNumber(tx: Tx, organizationId: string, key: string): Promise<number> {
  const rows = await tx.$queryRaw<{ last_value: number }[]>`
    INSERT INTO number_sequences (organization_id, key, last_value) VALUES (${organizationId}::uuid, ${key}, 1)
    ON CONFLICT (organization_id, key) DO UPDATE SET last_value = number_sequences.last_value + 1
    RETURNING last_value`;
  return Number(rows[0].last_value);
}

/** Belegnummer wie "WE-2026-00001" (Jahr nach deutscher Zeit) */
export async function nextDocumentNumber(tx: Tx, organizationId: string, prefix: string, now: Date, digits = 5): Promise<string> {
  const year = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric" }).format(now);
  const n = await nextNumber(tx, organizationId, `${prefix}-${year}`);
  return `${prefix}-${year}-${String(n).padStart(digits, "0")}`;
}
