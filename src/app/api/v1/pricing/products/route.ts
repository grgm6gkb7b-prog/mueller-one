import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { listPricing } from "@/modules/pricing/list";

/** GET /api/v1/pricing/products – Preisübersicht mit Prüffiltern (q, filter, categoryId, page, pageSize) */
export const GET = withAuth(async (req, ctx) => {
  return NextResponse.json(await listPricing(ctx, Object.fromEntries(new URL(req.url).searchParams)));
});
