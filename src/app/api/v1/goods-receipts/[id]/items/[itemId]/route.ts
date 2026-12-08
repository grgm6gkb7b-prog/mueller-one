import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { removeReceiptItem, updateReceiptItem } from "@/modules/receiving/service";

/** PATCH /api/v1/goods-receipts/{id}/items/{itemId} – Mengen, Lagerplatz, Zurückweisung */
export const PATCH = withAuth<{ id: string; itemId: string }>(async (req, ctx, { id, itemId }) => NextResponse.json(await updateReceiptItem(ctx, id, itemId, await readJson(req))));

/** DELETE /api/v1/goods-receipts/{id}/items/{itemId} */
export const DELETE = withAuth<{ id: string; itemId: string }>(async (_req, ctx, { id, itemId }) => {
  await removeReceiptItem(ctx, id, itemId);
  return new NextResponse(null, { status: 204 });
});
