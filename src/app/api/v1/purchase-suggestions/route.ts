import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { buildSuggestions, createOrdersFromSuggestion } from "@/modules/purchasing/suggestions";

/** GET /api/v1/purchase-suggestions?supplierId= – Bestellvorschlag nach Bestellpunktverfahren */
export const GET = withAuth(async (req, ctx) => NextResponse.json(await buildSuggestions(ctx, Object.fromEntries(new URL(req.url).searchParams))));

/** POST /api/v1/purchase-suggestions – ausgewählte Zeilen als Bestellentwürfe je Lieferant anlegen */
export const POST = withAuth(async (req, ctx) => NextResponse.json(await createOrdersFromSuggestion(ctx, await readJson(req)), { status: 201 }));
