import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { getProductHistory } from "@/modules/products/service";

/** GET /api/v1/products/{id}/history – Änderungshistorie (neueste zuerst) */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => {
  return NextResponse.json({ items: await getProductHistory(ctx, id) });
});
