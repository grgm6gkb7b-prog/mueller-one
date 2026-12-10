import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { addOrderItem } from "@/modules/purchasing/orders";

/** POST /api/v1/purchase-orders/{id}/items – Position hinzufügen (nur im Entwurf) */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await addOrderItem(ctx, id, await readJson(req)), { status: 201 }));
