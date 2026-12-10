import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { createOrder, listOrders } from "@/modules/purchasing/orders";

/** GET /api/v1/purchase-orders?status=OPEN|DRAFT|PENDING_APPROVAL|TO_SEND|IN_DELIVERY|OVERDUE|DONE|ALL&supplierId=&q= */
export const GET = withAuth(async (req, ctx) => NextResponse.json(await listOrders(ctx, Object.fromEntries(new URL(req.url).searchParams))));

/** POST /api/v1/purchase-orders – Bestellentwurf anlegen */
export const POST = withAuth(async (req, ctx) => NextResponse.json(await createOrder(ctx, await readJson(req)), { status: 201 }));
