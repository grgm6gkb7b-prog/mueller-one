import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { openShift } from "@/modules/pos/service";

/** POST /api/v1/pos/registers/{id}/shifts – Kasse mit Wechselgeld öffnen */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await openShift(ctx, id, await readJson(req)), { status: 201 }));
