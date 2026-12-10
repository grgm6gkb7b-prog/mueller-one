import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { removeOrderItem, updateOrderItem } from "@/modules/purchasing/orders";

/** PATCH /api/v1/purchase-orders/{id}/items/{itemId} – Menge, Bestelleinheit, Preis (nur im Entwurf) */
export const PATCH = withAuth<{ id: string; itemId: string }>(async (req, ctx, { id, itemId }) => NextResponse.json(await updateOrderItem(ctx, id, itemId, await readJson(req))));

/** DELETE /api/v1/purchase-orders/{id}/items/{itemId} */
export const DELETE = withAuth<{ id: string; itemId: string }>(async (_req, ctx, { id, itemId }) => NextResponse.json(await removeOrderItem(ctx, id, itemId)));
