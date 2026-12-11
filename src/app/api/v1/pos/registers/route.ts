import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { createRegister, listRegisters } from "@/modules/pos/service";

/** GET /api/v1/pos/registers – Kassen mit offener Schicht */
export const GET = withAuth(async (_req, ctx) => NextResponse.json(await listRegisters(ctx)));

/** POST /api/v1/pos/registers – Kasse anlegen */
export const POST = withAuth(async (req, ctx) => NextResponse.json(await createRegister(ctx, await readJson(req)), { status: 201 }));
