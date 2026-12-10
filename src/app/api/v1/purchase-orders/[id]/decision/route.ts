import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { decideOrder } from "@/modules/purchasing/orders";

/** POST /api/v1/purchase-orders/{id}/decision – freigeben oder ablehnen (Vier-Augen-Prinzip) */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await decideOrder(ctx, id, await readJson(req))));
