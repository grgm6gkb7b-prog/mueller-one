import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { rankSuppliers } from "@/modules/purchasing/rating";

/** GET /api/v1/supplier-ratings?from=&to= – Rangliste der Lieferanten mit Punktzahl, Note und Kriterien */
export const GET = withAuth(async (req, ctx) => NextResponse.json(await rankSuppliers(ctx, Object.fromEntries(new URL(req.url).searchParams))));
