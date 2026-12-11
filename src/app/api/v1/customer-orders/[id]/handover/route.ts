import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { handoverSalesOrder } from "@/modules/sales/orders";

/** POST /api/v1/customer-orders/{id}/handover – Ware ausgeben (Abholung/Lieferung), idempotent über idempotencyKey bzw. Header Idempotency-Key */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => {
  const body = (await readJson(req)) as Record<string, unknown>;
  const header = req.headers.get("Idempotency-Key");
  const result = await handoverSalesOrder(ctx, id, header && !body?.idempotencyKey ? { ...body, idempotencyKey: header } : body);
  return NextResponse.json(result, { status: result.replayed ? 200 : 201 });
});
