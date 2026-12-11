import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { getSpaceOverview } from "@/modules/space/service";

/** GET /api/v1/space?storeId= – Marktplan mit Regalen, Kennzahlen, Hinweisen und Artikeln ohne Regalplatz */
export const GET = withAuth(async (req, ctx) => NextResponse.json(await getSpaceOverview(ctx, Object.fromEntries(new URL(req.url).searchParams))));
