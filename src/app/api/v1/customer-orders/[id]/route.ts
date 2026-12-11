import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { getSalesOrder, updateSalesOrder } from "@/modules/sales/orders";

/** GET /api/v1/customer-orders/{id} */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await getSalesOrder(ctx, id)));

/** PATCH /api/v1/customer-orders/{id} – Kopfdaten im Angebot bzw. in der Erfassung (optimistische Sperre über version) */
export const PATCH = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await updateSalesOrder(ctx, id, await readJson(req))));
