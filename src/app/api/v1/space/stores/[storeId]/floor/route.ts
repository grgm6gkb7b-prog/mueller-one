import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { updateFloor } from "@/modules/space/service";

/** PUT /api/v1/space/stores/{storeId}/floor – Grundfläche des Verkaufsraums (Zentimeter) */
export const PUT = withAuth<{ storeId: string }>(async (req, ctx, { storeId }) => NextResponse.json(await updateFloor(ctx, storeId, await readJson(req))));
