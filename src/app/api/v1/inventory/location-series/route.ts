import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { createLocationSeries } from "@/modules/inventory/settings";

/** POST /api/v1/inventory/location-series – Lagerplätze in Serie; mit preview: true nur Vorschau */
export const POST = withAuth(async (req, ctx) => {
  const r = await createLocationSeries(ctx, await readJson(req));
  return NextResponse.json(r, { status: r.created > 0 ? 201 : 200 });
});
