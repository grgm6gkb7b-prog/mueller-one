import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { completeReceipt } from "@/modules/pos/service";

/** POST /api/v1/pos/receipts/{id}/complete – bezahlen und abschließen (idempotent) */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => {
  const result = await completeReceipt(ctx, id, await readJson(req));
  return NextResponse.json(result, { status: result.replayed ? 200 : 201 });
});
