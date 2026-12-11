import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { removeSupplierReturnItem, updateSupplierReturnItem } from "@/modules/returns/supplier";

/** PATCH /api/v1/supplier-returns/{id}/items/{itemId} (nur in Erfassung) */
export const PATCH = withAuth<{ id: string; itemId: string }>(async (req, ctx, { id, itemId }) => NextResponse.json(await updateSupplierReturnItem(ctx, id, itemId, await readJson(req))));

/** DELETE /api/v1/supplier-returns/{id}/items/{itemId} */
export const DELETE = withAuth<{ id: string; itemId: string }>(async (_req, ctx, { id, itemId }) => NextResponse.json(await removeSupplierReturnItem(ctx, id, itemId)));
