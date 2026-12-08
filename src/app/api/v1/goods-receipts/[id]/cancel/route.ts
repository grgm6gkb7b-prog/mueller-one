import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { cancelReceipt } from "@/modules/receiving/service";

/** POST /api/v1/goods-receipts/{id}/cancel – Entwurf verwerfen bzw. gebuchten Eingang stornieren { reason } */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await cancelReceipt(ctx, id, await readJson(req))));
