import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { listReceipts } from "@/modules/pos/service";

/** GET /api/v1/pos/receipts?registerId=&shiftId=&status=&q= – Bonjournal */
export const GET = withAuth(async (req, ctx) => NextResponse.json(await listReceipts(ctx, Object.fromEntries(new URL(req.url).searchParams))));
