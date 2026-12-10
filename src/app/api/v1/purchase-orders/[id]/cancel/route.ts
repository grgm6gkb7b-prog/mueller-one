import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { cancelOrder } from "@/modules/purchasing/orders";

/** POST /api/v1/purchase-orders/{id}/cancel – stornieren (ohne Lieferung) bzw. Rest stornieren und abschließen */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await cancelOrder(ctx, id, await readJson(req))));
