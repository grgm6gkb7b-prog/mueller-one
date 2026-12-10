import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { scanReceiptItem } from "@/modules/receiving/service";

/** POST /api/v1/goods-receipts/{id}/scan – { code | productId, quantity, damaged } */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await scanReceiptItem(ctx, id, await readJson(req))));
