import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { updateStore } from "@/modules/inventory/settings";

/** PATCH /api/v1/inventory/stores/{id} – { name, street, postalCode, city, country, isActive } */
export const PATCH = withAuth<{ id: string }>(async (req, ctx, { id }) => {
  await updateStore(ctx, id, await readJson(req));
  return new NextResponse(null, { status: 204 });
});
