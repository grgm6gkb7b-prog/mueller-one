import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { postReceipt } from "@/modules/receiving/service";

/** POST /api/v1/goods-receipts/{id}/post – buchen (wiederholbar, bucht genau einmal) */
export const POST = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await postReceipt(ctx, id)));
