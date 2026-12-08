import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { getTemplate, updateTemplate } from "@/modules/labels/service";

/** GET /api/v1/labels/templates/{id} */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await getTemplate(ctx, id)));

/** PUT /api/v1/labels/templates/{id} – speichert eine neue Version (baseVersion = optimistische Sperre) */
export const PUT = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await updateTemplate(ctx, id, await readJson(req))));
