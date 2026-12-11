import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { applyAssortmentClasses } from "@/modules/assortment/service";

/** POST /api/v1/assortment/apply – berechnete ABC/XYZ-Klassen in den Artikelstamm übernehmen (protokolliert) */
export const POST = withAuth(async (req, ctx) => NextResponse.json(await applyAssortmentClasses(ctx, await readJson(req)), { status: 201 }));
