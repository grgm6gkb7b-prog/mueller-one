import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { createTemplate, listTemplates } from "@/modules/labels/service";

/** GET /api/v1/labels/templates?all=1 */
export const GET = withAuth(async (req, ctx) => {
  return NextResponse.json(await listTemplates(ctx, { includeInactive: new URL(req.url).searchParams.get("all") === "1" }));
});

/** POST /api/v1/labels/templates – Vorlage anlegen (Version 1) */
export const POST = withAuth(async (req, ctx) => NextResponse.json(await createTemplate(ctx, await readJson(req)), { status: 201 }));
