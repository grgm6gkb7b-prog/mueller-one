import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { updateWarehouse } from "@/modules/inventory/settings";

/** PATCH /api/v1/inventory/warehouses/{id} – { name, isActive } */
export const PATCH = withAuth<{ id: string }>(async (req, ctx, { id }) => {
  await updateWarehouse(ctx, id, await readJson(req));
  return new NextResponse(null, { status: 204 });
});
