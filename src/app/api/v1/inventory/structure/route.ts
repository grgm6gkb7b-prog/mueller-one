import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { createStructure, getStructure } from "@/modules/inventory/settings";

/** GET /api/v1/inventory/structure – Märkte, Lager und Lagerplätze */
export const GET = withAuth(async (_req, ctx) => NextResponse.json(await getStructure(ctx)));

/** POST /api/v1/inventory/structure – { kind: "STORE" | "WAREHOUSE" | "LOCATION", … } */
export const POST = withAuth(async (req, ctx) => NextResponse.json(await createStructure(ctx, await readJson(req)), { status: 201 }));
