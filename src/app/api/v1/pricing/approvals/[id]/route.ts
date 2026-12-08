import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { decideApproval } from "@/modules/pricing/service";

/** POST /api/v1/pricing/approvals/{id} – { decision: "APPROVE" | "REJECT", comment } */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => {
  return NextResponse.json(await decideApproval(ctx, id, await readJson(req)));
});
