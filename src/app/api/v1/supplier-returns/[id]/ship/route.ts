import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { shipSupplierReturn } from "@/modules/returns/supplier";

/** POST /api/v1/supplier-returns/{id}/ship – Rücksendung versenden (Ware ausbuchen), idempotent */
export const POST = withAuth<{ id: string }>(async (_req, ctx, { id }) => {
  const result = await shipSupplierReturn(ctx, id);
  return NextResponse.json(result, { status: result.replayed ? 200 : 201 });
});
