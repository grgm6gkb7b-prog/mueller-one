import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { cancelSalesOrder } from "@/modules/sales/orders";

/** POST /api/v1/customer-orders/{id}/cancel – stornieren bzw. nach Teilausgabe Rest stornieren und abschließen */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await cancelSalesOrder(ctx, id, await readJson(req))));
