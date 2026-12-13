import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { biDetail } from "@/modules/bi/service";

/** GET /api/v1/bi/kpis/{key}?from=&to=&storeId=&categoryId= – Kennzahl mit Definition, Verlauf und Drill-down */
export const GET = withAuth<{ key: string }>(async (req, ctx, { key }) => NextResponse.json(await biDetail(ctx, key, Object.fromEntries(new URL(req.url).searchParams))));
