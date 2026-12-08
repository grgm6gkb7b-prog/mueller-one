import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { getProductPricing, updatePricingParams } from "@/modules/pricing/service";

/** GET /api/v1/pricing/products/{id} – Kalkulation, gültige Preise und Preishistorie */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => {
  return NextResponse.json(await getProductPricing(ctx, id));
});

/** PUT /api/v1/pricing/products/{id} – Kalkulationsparameter und Einkaufskonditionen (Feld "version" = optimistische Sperre) */
export const PUT = withAuth<{ id: string }>(async (req, ctx, { id }) => {
  const body = (await readJson(req)) as Record<string, unknown>;
  const { version, ...rest } = body ?? {};
  await updatePricingParams(ctx, id, rest, typeof version === "number" ? version : undefined);
  return NextResponse.json(await getProductPricing(ctx, id));
});
