import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { removePlacement, updatePlacement } from "@/modules/space/service";

/** PUT /api/v1/space/fixtures/{id}/placements/{placementId} – Boden, Position, Facings ändern */
export const PUT = withAuth<{ id: string; placementId: string }>(async (req, ctx, { id, placementId }) => NextResponse.json(await updatePlacement(ctx, id, placementId, await readJson(req))));

/** DELETE /api/v1/space/fixtures/{id}/placements/{placementId} */
export const DELETE = withAuth<{ id: string; placementId: string }>(async (_req, ctx, { id, placementId }) => NextResponse.json(await removePlacement(ctx, id, placementId)));
