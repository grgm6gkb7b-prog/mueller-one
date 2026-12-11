import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { deleteFixture, getFixture, updateFixture } from "@/modules/space/service";

/** GET /api/v1/space/fixtures/{id} – Regal mit Böden, Platzierungen und Bewertung */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await getFixture(ctx, id)));

/** PUT /api/v1/space/fixtures/{id} – Regal ändern (optimistische Sperre über version) */
export const PUT = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await updateFixture(ctx, id, await readJson(req))));

/** DELETE /api/v1/space/fixtures/{id} – leeres Regal löschen */
export const DELETE = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await deleteFixture(ctx, id)));
