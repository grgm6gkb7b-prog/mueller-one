import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { requirePermission } from "@/server/authz/guard";
import { runPriceScheduler } from "@/modules/pricing/scheduler";

/** POST /api/v1/pricing/scheduler – fällige Preiswechsel der eigenen Organisation sofort verarbeiten */
export const POST = withAuth(async (_req, ctx) => {
  requirePermission(ctx, "price.settings");
  return NextResponse.json(await runPriceScheduler({ organizationId: ctx.organizationId }));
});
