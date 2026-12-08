import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { reversePosting } from "@/modules/inventory/service";

/** POST /api/v1/inventory/postings/{id}/reverse – Storno per Gegenbuchung { reason } */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => {
  const r = await reversePosting(ctx, id, await readJson(req));
  return NextResponse.json(r, { status: r.replayed ? 200 : 201 });
});
