import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { createCondition, getConditions } from "@/modules/purchasing/conditions";

/** GET /api/v1/suppliers/{id}/conditions – Staffelpreise, befristete EK, Boni und Bonusstand */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await getConditions(ctx, id)));

/** POST /api/v1/suppliers/{id}/conditions – Kondition anlegen (kind TIER_PRICE oder BONUS) */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await createCondition(ctx, id, await readJson(req)), { status: 201 }));
