import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { getReceipt } from "@/modules/pos/service";

/** GET /api/v1/pos/receipts/{id} – Kassenbon mit TSE-Daten */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await getReceipt(ctx, id)));
