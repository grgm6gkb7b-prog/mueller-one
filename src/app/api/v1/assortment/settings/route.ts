import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { getAssortmentSettings, updateAssortmentSettings } from "@/modules/assortment/service";

/** GET /api/v1/assortment/settings */
export const GET = withAuth(async (_req, ctx) => NextResponse.json(await getAssortmentSettings(ctx)));

/** PUT /api/v1/assortment/settings – Zeitraum, ABC- und XYZ-Grenzen, Langsamdreher-Frist */
export const PUT = withAuth(async (req, ctx) => NextResponse.json(await updateAssortmentSettings(ctx, await readJson(req))));
