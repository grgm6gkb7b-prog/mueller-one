/**
 * Bestimmung des gültigen Verkaufspreises zu einem Zeitpunkt (reine Funktion).
 *
 * Kandidaten sind freigegebene Preise (status APPROVED) mit effective_from ≤ t und
 * (valid_to leer oder valid_to > t). Rangfolge:
 *   1. Aktionspreis der lokalen Preisliste des Marktes
 *   2. Aktionspreis der zentralen Preisliste
 *   3. Normalpreis der lokalen Preisliste
 *   4. Normalpreis der zentralen Preisliste
 * Innerhalb einer Stufe gewinnt der zuletzt wirksam gewordene Preis (effective_from, dann created_at).
 */
export type PriceCandidate = {
  id: string;
  priceListId: string;
  type: "REGULAR" | "PROMOTION";
  status: string;
  grossPrice: string;
  effectiveFrom: Date | null;
  validTo: Date | null;
  createdAt: Date;
};

export function isActiveAt(p: PriceCandidate, at: Date): boolean {
  return p.status === "APPROVED" && p.effectiveFrom !== null && p.effectiveFrom <= at && (p.validTo === null || p.validTo > at);
}

function latest<T extends PriceCandidate>(list: T[]): T | null {
  let best: T | null = null;
  for (const p of list) {
    if (
      !best ||
      p.effectiveFrom!.getTime() > best.effectiveFrom!.getTime() ||
      (p.effectiveFrom!.getTime() === best.effectiveFrom!.getTime() && p.createdAt.getTime() > best.createdAt.getTime())
    ) {
      best = p;
    }
  }
  return best;
}

export type ResolvedPrice<T extends PriceCandidate> = {
  effective: T | null;
  regular: T | null;
  promotion: T | null;
  /** true, wenn der wirksame Preis aus der lokalen Preisliste stammt */
  isLocal: boolean;
};

/**
 * @param candidates Preise eines Artikels aus der zentralen und ggf. der lokalen Liste
 * @param centralListId ID der zentralen Preisliste
 * @param storeListId ID der lokalen Preisliste (null = zentrale Sicht)
 */
export function pickPrice<T extends PriceCandidate>(candidates: T[], at: Date, centralListId: string, storeListId: string | null = null): ResolvedPrice<T> {
  const active = candidates.filter((c) => isActiveAt(c, at));
  const of = (list: string | null, type: PriceCandidate["type"]) => (list ? latest(active.filter((c) => c.priceListId === list && c.type === type)) : null);
  const localPromo = of(storeListId, "PROMOTION");
  const centralPromo = of(centralListId, "PROMOTION");
  const localRegular = of(storeListId, "REGULAR");
  const centralRegular = of(centralListId, "REGULAR");
  const promotion = localPromo ?? centralPromo;
  const regular = localRegular ?? centralRegular;
  const effective = promotion ?? regular;
  return { effective, regular, promotion, isLocal: effective !== null && effective.priceListId === storeListId };
}
