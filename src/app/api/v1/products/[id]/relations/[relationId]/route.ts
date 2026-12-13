import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { removeRelation } from "@/modules/products/relations";

/** DELETE /api/v1/products/{id}/relations/{relationId} – Bezug entfernen */
export const DELETE = withAuth<{ id: string; relationId: string }>(async (_req, ctx, { id, relationId }) => NextResponse.json(await removeRelation(ctx, id, relationId)));
