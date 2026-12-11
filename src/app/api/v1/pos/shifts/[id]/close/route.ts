import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { closeShift } from "@/modules/pos/service";

/** POST /api/v1/pos/shifts/{id}/close – Tagesabschluss (Z-Bon) mit gezähltem Bargeld */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await closeShift(ctx, id, await readJson(req))));
