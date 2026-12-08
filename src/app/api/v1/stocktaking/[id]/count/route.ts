import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { recordCount } from "@/modules/stocktaking/service";

/** POST /api/v1/stocktaking/{id}/count – { code | productId, locationId, quantity, mode: SET|ADD } */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await recordCount(ctx, id, await readJson(req))));
