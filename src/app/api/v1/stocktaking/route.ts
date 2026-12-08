import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { createSession, listSessions } from "@/modules/stocktaking/service";

/** GET /api/v1/stocktaking?status=COUNTING|DONE|ALL */
export const GET = withAuth(async (req, ctx) => NextResponse.json(await listSessions(ctx, { status: new URL(req.url).searchParams.get("status") ?? undefined })));

/** POST /api/v1/stocktaking – Inventur anlegen (Stichtag = jetzt, Lagerplätze werden gesperrt) */
export const POST = withAuth(async (req, ctx) => NextResponse.json(await createSession(ctx, await readJson(req)), { status: 201 }));
