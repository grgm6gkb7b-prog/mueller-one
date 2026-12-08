import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { commitImportBatch } from "@/modules/products/import/service";

/** POST /api/v1/imports/{id}/commit – geprüften Import übernehmen (idempotent) */
export const POST = withAuth<{ id: string }>(async (_req, ctx, { id }) => {
  return NextResponse.json(await commitImportBatch(ctx, id));
});
