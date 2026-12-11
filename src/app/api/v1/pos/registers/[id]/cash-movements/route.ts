import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { recordCashMovement } from "@/modules/pos/service";

/** POST /api/v1/pos/registers/{id}/cash-movements – Einlage oder Entnahme */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await recordCashMovement(ctx, id, await readJson(req)), { status: 201 }));
