import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { addVariant } from "@/modules/products/relations";

/** POST /api/v1/products/{id}/variants – Artikel als Variante zuordnen ({ variantProductId, attributes }) */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await addVariant(ctx, id, await readJson(req)), { status: 201 }));
