import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { addJobItems } from "@/modules/labels/service";

/** POST /api/v1/labels/jobs/{id}/items – Artikel zu einem offenen Auftrag hinzufügen */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await addJobItems(ctx, id, await readJson(req))));
