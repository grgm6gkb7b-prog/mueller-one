import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { listStock } from "@/modules/inventory/service";

/** GET /api/v1/inventory/stock?q=&warehouseId=&filter=&page= – Bestandsübersicht je Artikel */
export const GET = withAuth(async (req, ctx) => NextResponse.json(await listStock(ctx, Object.fromEntries(new URL(req.url).searchParams))));
