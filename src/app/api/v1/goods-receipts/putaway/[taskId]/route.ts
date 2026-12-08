import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { completePutaway } from "@/modules/receiving/service";

/** POST /api/v1/goods-receipts/putaway/{taskId} – Einräumen bestätigen */
export const POST = withAuth<{ taskId: string }>(async (_req, ctx, { taskId }) => {
  await completePutaway(ctx, taskId);
  return new NextResponse(null, { status: 204 });
});
