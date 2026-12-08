import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { validateImportBatch } from "@/modules/products/import/service";

/** POST /api/v1/imports/{id}/validate – Testimport ohne Produktivbuchung */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => {
  return NextResponse.json(await validateImportBatch(ctx, id, await readJson(req)));
});
