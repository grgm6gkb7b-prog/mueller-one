import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { proposePrice } from "@/modules/pricing/service";

/** POST /api/v1/pricing/products/{id}/prices – Preisänderung anlegen (ggf. mit Freigabeantrag) */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => {
  return NextResponse.json(await proposePrice(ctx, id, await readJson(req)), { status: 201 });
});
