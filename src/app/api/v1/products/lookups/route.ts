import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { requirePermission } from "@/server/authz/guard";
import { loadLookups } from "@/modules/products/service";

/** GET /api/v1/products/lookups – Warengruppen, Steuerschlüssel, Einheiten, Lieferanten */
export const GET = withAuth(async (_req, ctx) => {
  requirePermission(ctx, "product.read");
  return NextResponse.json(await loadLookups(ctx.organizationId));
});
