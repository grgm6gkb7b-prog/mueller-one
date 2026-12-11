import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { reserveSalesOrder } from "@/modules/sales/orders";

/** POST /api/v1/customer-orders/{id}/reserve – fehlende Mengen aus inzwischen freiem Bestand reservieren */
export const POST = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await reserveSalesOrder(ctx, id)));
