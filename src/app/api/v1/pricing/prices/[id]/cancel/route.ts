import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { cancelPrice } from "@/modules/pricing/service";

/** POST /api/v1/pricing/prices/{id}/cancel – beantragten oder noch nicht wirksamen Preis zurückziehen */
export const POST = withAuth<{ id: string }>(async (_req, ctx, { id }) => {
  await cancelPrice(ctx, id);
  return NextResponse.json({ ok: true });
});
