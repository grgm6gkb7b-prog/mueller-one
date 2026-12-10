import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { confirmOrder } from "@/modules/purchasing/orders";

/** POST /api/v1/purchase-orders/{id}/confirm – Auftragsbestätigung erfassen */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await confirmOrder(ctx, id, await readJson(req))));
