import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { procureSalesOrder } from "@/modules/sales/orders";

/** POST /api/v1/customer-orders/{id}/procure – fehlende Ware beim Lieferanten bestellen (Bestellentwürfe mit Kundenbezug) */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await procureSalesOrder(ctx, id, await readJson(req).catch(() => ({}))), { status: 201 }));
