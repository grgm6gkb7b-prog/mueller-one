import type { Prisma } from "@/generated/prisma/client";
import { nextNumber } from "@/modules/inventory/numbers";

type Tx = Prisma.TransactionClient;

/** Schlüssel des Nummernkreises für neue Artikelnummern (Entscheidung E4: automatisch fortlaufend). */
export const ARTICLE_NUMBER_SEQUENCE = "ARTIKELNUMMER";

/** Erste automatisch vergebene Nummer, wenn noch keine rein numerischen Artikelnummern existieren. */
export const ARTICLE_NUMBER_START = 100000;

/**
 * Vergibt die nächste freie Artikelnummer innerhalb der Transaktion.
 *
 * Beim ersten Aufruf startet der Nummernkreis hinter der höchsten vorhandenen rein numerischen
 * Artikelnummer (z. B. aus dem Altsystem importiert). Nummern, die später manuell oder per Import
 * belegt wurden, werden übersprungen. Wird die Transaktion zurückgerollt, wird keine Nummer verbraucht.
 */
export async function nextArticleNumber(tx: Tx, organizationId: string): Promise<string> {
  await tx.$executeRaw`
    INSERT INTO number_sequences (organization_id, key, last_value)
    SELECT ${organizationId}::uuid, ${ARTICLE_NUMBER_SEQUENCE},
           GREATEST(${ARTICLE_NUMBER_START - 1}::int, COALESCE(MAX(article_number::int), 0))
      FROM products
     WHERE organization_id = ${organizationId}::uuid AND article_number ~ '^[0-9]{1,9}$'
    ON CONFLICT (organization_id, key) DO NOTHING`;

  for (let attempt = 0; attempt < 1000; attempt++) {
    const candidate = String(await nextNumber(tx, organizationId, ARTICLE_NUMBER_SEQUENCE));
    const taken = await tx.product.findFirst({ where: { organizationId, articleNumber: candidate }, select: { id: true } });
    if (!taken) return candidate;
  }
  throw new Error("Keine freie Artikelnummer gefunden.");
}
