import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { getProduct, updateProduct } from "@/modules/products/service";

/** GET /api/v1/products/{id} */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => {
  return NextResponse.json(await getProduct(ctx, id));
});

/** PUT /api/v1/products/{id} – vollständige Aktualisierung mit optimistischer Sperre (Feld "version") */
export const PUT = withAuth<{ id: string }>(async (req, ctx, { id }) => {
  return NextResponse.json(await updateProduct(ctx, id, await readJson(req)));
});
