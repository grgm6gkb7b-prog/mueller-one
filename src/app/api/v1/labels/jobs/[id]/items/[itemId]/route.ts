import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { removeJobItem } from "@/modules/labels/service";

/** DELETE /api/v1/labels/jobs/{id}/items/{itemId} */
export const DELETE = withAuth<{ id: string; itemId: string }>(async (_req, ctx, { id, itemId }) => {
  await removeJobItem(ctx, id, itemId);
  return NextResponse.json({ ok: true });
});
