import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { updateLocation } from "@/modules/inventory/settings";

/** PATCH /api/v1/inventory/locations/{id} – { zone, description, isActive } */
export const PATCH = withAuth<{ id: string }>(async (req, ctx, { id }) => {
  await updateLocation(ctx, id, await readJson(req));
  return new NextResponse(null, { status: 204 });
});
