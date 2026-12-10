import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { getProductStock } from "@/modules/inventory/service";

/** GET /api/v1/inventory/stock/{productId} – Bestand je Lagerplatz und Bestandsart, Bewegungen, Reservierungen */
export const GET = withAuth<{ productId: string }>(async (_req, ctx, { productId }) => NextResponse.json(await getProductStock(ctx, productId)));
