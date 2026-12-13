import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { addRelation } from "@/modules/products/relations";

/** POST /api/v1/products/{id}/relations – Ersatz-, Alternativ- oder Zubehörartikel ({ relatedProductId, type }) */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await addRelation(ctx, id, await readJson(req)), { status: 201 }));
