import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { getShift } from "@/modules/pos/service";

/** GET /api/v1/pos/shifts/{id} – Schicht mit X- bzw. Z-Bon-Summen */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await getShift(ctx, id)));
