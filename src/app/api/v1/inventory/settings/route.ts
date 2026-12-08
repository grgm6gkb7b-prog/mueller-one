import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { getInventorySettings, updateInventorySettings } from "@/modules/inventory/settings";

/** GET /api/v1/inventory/settings – Bestandsregeln */
export const GET = withAuth(async (_req, ctx) => NextResponse.json(await getInventorySettings(ctx)));

/** PUT /api/v1/inventory/settings */
export const PUT = withAuth(async (req, ctx) => NextResponse.json(await updateInventorySettings(ctx, await readJson(req))));
