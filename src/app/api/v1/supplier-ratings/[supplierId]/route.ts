import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { supplierRating } from "@/modules/purchasing/rating";

/** GET /api/v1/supplier-ratings/{supplierId}?from=&to= – Bewertung eines Lieferanten mit Auffälligkeiten und Monatsverlauf */
export const GET = withAuth<{ supplierId: string }>(async (req, ctx, { supplierId }) => NextResponse.json(await supplierRating(ctx, supplierId, Object.fromEntries(new URL(req.url).searchParams))));
