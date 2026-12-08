import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { createJob, listJobs } from "@/modules/labels/service";

/** GET /api/v1/labels/jobs?status=OPEN|DONE|ALL – Druckwarteschlange */
export const GET = withAuth(async (req, ctx) => NextResponse.json(await listJobs(ctx, { status: new URL(req.url).searchParams.get("status") ?? undefined })));

/** POST /api/v1/labels/jobs – manuellen Druckauftrag anlegen (Artikel oder Warengruppe) */
export const POST = withAuth(async (req, ctx) => NextResponse.json(await createJob(ctx, await readJson(req)), { status: 201 }));
