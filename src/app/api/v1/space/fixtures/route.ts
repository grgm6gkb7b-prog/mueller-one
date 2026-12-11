import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { createFixture } from "@/modules/space/service";

/** POST /api/v1/space/fixtures – Regal anlegen */
export const POST = withAuth(async (req, ctx) => NextResponse.json(await createFixture(ctx, await readJson(req)), { status: 201 }));
