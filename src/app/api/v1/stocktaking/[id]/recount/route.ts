import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { requestRecount } from "@/modules/stocktaking/service";

/** POST /api/v1/stocktaking/{id}/recount – { itemIds } */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await requestRecount(ctx, id, await readJson(req))));
