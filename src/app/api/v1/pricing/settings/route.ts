import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { getPricingSettings, updatePricingSettings } from "@/modules/pricing/service";

/** GET /api/v1/pricing/settings */
export const GET = withAuth(async (_req, ctx) => NextResponse.json(await getPricingSettings(ctx)));

/** PUT /api/v1/pricing/settings – Freigabeschwellen, Zielspannen, Rundung, automatische Druckaufträge */
export const PUT = withAuth(async (req, ctx) => NextResponse.json(await updatePricingSettings(ctx, await readJson(req))));
