import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { getPosting } from "@/modules/inventory/service";

/** GET /api/v1/inventory/postings/{id} */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await getPosting(ctx, id)));
