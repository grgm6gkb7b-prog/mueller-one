import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { previewPrice } from "@/modules/pricing/service";

/** POST /api/v1/pricing/products/{id}/preview – Preisvorschlag prüfen, ohne zu speichern */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => {
  return NextResponse.json(await previewPrice(ctx, id, await readJson(req)));
});
