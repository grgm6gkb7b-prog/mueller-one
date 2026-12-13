import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { getCompany, updateCompany } from "@/modules/pos/dsfinvk/service";

/** GET /api/v1/pos/company – Unternehmensdaten für Kassenbelege und DSFinV-K */
export const GET = withAuth(async (_req, ctx) => NextResponse.json(await getCompany(ctx)));

/** PATCH /api/v1/pos/company – Unternehmensdaten ändern (pos.manage) */
export const PATCH = withAuth(async (req, ctx) => NextResponse.json(await updateCompany(ctx, await readJson(req))));
