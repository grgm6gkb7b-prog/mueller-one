import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { postCustomerReturn } from "@/modules/returns/customer";

/** POST /api/v1/customer-returns/{id}/post – Retoure buchen (Ware je Zustand einbuchen), idempotent */
export const POST = withAuth<{ id: string }>(async (_req, ctx, { id }) => {
  const result = await postCustomerReturn(ctx, id);
  return NextResponse.json(result, { status: result.replayed ? 200 : 201 });
});
