import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { buildAssortmentAnalysis } from "@/modules/assortment/service";

/** GET /api/v1/assortment?view=ALL|CHANGES|SLOW|NO_SALES&cell=AX&abc=&categoryId=&q= – ABC/XYZ-Analyse und Langsamdreher */
export const GET = withAuth(async (req, ctx) => {
  const { items: _all, filtered, ...rest } = await buildAssortmentAnalysis(ctx, Object.fromEntries(new URL(req.url).searchParams));
  return NextResponse.json({ ...rest, items: filtered });
});
