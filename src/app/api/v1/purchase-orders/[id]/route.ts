import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { getOrder, updateOrder } from "@/modules/purchasing/orders";

/** GET /api/v1/purchase-orders/{id} */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await getOrder(ctx, id)));

/** PATCH /api/v1/purchase-orders/{id} – Kopfdaten im Entwurf (optimistische Sperre über version) */
export const PATCH = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await updateOrder(ctx, id, await readJson(req))));
