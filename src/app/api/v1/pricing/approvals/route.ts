import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { listApprovals } from "@/modules/pricing/service";

/** GET /api/v1/pricing/approvals?status=PENDING|APPROVED|REJECTED|CANCELLED|ALL */
export const GET = withAuth(async (req, ctx) => {
  const status = new URL(req.url).searchParams.get("status") ?? undefined;
  return NextResponse.json(await listApprovals(ctx, { status }));
});
