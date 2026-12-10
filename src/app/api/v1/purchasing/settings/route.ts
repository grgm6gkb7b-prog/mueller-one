import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { getPurchasingSettings, updatePurchasingSettings } from "@/modules/purchasing/settings";

/** GET /api/v1/purchasing/settings */
export const GET = withAuth(async (_req, ctx) => NextResponse.json(await getPurchasingSettings(ctx)));

/** PUT /api/v1/purchasing/settings – Freigabeschwelle und Bedarfszeitraum */
export const PUT = withAuth(async (req, ctx) => NextResponse.json(await updatePurchasingSettings(ctx, await readJson(req))));
