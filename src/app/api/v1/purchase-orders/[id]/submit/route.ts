import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { submitOrder } from "@/modules/purchasing/orders";

/** POST /api/v1/purchase-orders/{id}/submit – übermitteln: unter der Freigabeschwelle freigegeben, sonst zur Freigabe */
export const POST = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await submitOrder(ctx, id)));
