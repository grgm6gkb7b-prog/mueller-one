import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { postSession } from "@/modules/stocktaking/service";

/** POST /api/v1/stocktaking/{id}/post – Differenzen buchen { zeroUncounted } */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await postSession(ctx, id, await readJson(req))));
