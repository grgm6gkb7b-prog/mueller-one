import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { getProductLinks } from "@/modules/products/relations";

/** GET /api/v1/products/{id}/links – Hauptartikel, Varianten, Ersatz-, Alternativ- und Zubehörartikel */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await getProductLinks(ctx, id)));
