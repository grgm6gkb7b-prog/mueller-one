import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { getImportBatch } from "@/modules/products/import/service";

export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => {
  return NextResponse.json(await getImportBatch(ctx, id));
});
