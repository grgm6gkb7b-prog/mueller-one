import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { endCondition } from "@/modules/purchasing/conditions";

/** POST /api/v1/suppliers/{id}/conditions/{conditionId}/end – Kondition mit Begründung beenden */
export const POST = withAuth<{ id: string; conditionId: string }>(async (req, ctx, { id, conditionId }) => NextResponse.json(await endCondition(ctx, id, conditionId, await readJson(req))));
