import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { removeCustomerReturnItem, updateCustomerReturnItem } from "@/modules/returns/customer";

/** PATCH /api/v1/customer-returns/{id}/items/{itemId} (nur in Erfassung) */
export const PATCH = withAuth<{ id: string; itemId: string }>(async (req, ctx, { id, itemId }) => NextResponse.json(await updateCustomerReturnItem(ctx, id, itemId, await readJson(req))));

/** DELETE /api/v1/customer-returns/{id}/items/{itemId} */
export const DELETE = withAuth<{ id: string; itemId: string }>(async (_req, ctx, { id, itemId }) => NextResponse.json(await removeCustomerReturnItem(ctx, id, itemId)));
