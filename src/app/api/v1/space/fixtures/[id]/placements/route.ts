import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { addPlacement } from "@/modules/space/service";

/** POST /api/v1/space/fixtures/{id}/placements – Artikel auf einem Boden platzieren */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await addPlacement(ctx, id, await readJson(req)), { status: 201 }));
