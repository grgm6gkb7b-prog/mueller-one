import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { removeSalesItem, updateSalesItem } from "@/modules/sales/orders";

/** PATCH /api/v1/customer-orders/{id}/items/{itemId} – Menge, Preis, Rabatt (nur Angebot/Erfassung) */
export const PATCH = withAuth<{ id: string; itemId: string }>(async (req, ctx, { id, itemId }) => NextResponse.json(await updateSalesItem(ctx, id, itemId, await readJson(req))));

/** DELETE /api/v1/customer-orders/{id}/items/{itemId} */
export const DELETE = withAuth<{ id: string; itemId: string }>(async (_req, ctx, { id, itemId }) => NextResponse.json(await removeSalesItem(ctx, id, itemId)));
