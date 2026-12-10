import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { createSalesOrder, listSalesOrders } from "@/modules/sales/orders";

/** GET /api/v1/customer-orders?status=OPEN|QUOTE|DRAFT|TO_PROCURE|READY|OVERDUE|DONE|ALL&customerId=&q= */
export const GET = withAuth(async (req, ctx) => NextResponse.json(await listSalesOrders(ctx, Object.fromEntries(new URL(req.url).searchParams))));

/** POST /api/v1/customer-orders – Angebot (kind=QUOTE) oder Auftrag (kind=ORDER) anlegen */
export const POST = withAuth(async (req, ctx) => NextResponse.json(await createSalesOrder(ctx, await readJson(req)), { status: 201 }));
