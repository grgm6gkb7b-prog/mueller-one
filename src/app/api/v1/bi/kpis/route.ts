import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { biOverview } from "@/modules/bi/service";

/** GET /api/v1/bi/kpis?from=&to=&storeId=&categoryId= – alle Kennzahlen mit Vorperiode */
export const GET = withAuth(async (req, ctx) => NextResponse.json(await biOverview(ctx, Object.fromEntries(new URL(req.url).searchParams))));
