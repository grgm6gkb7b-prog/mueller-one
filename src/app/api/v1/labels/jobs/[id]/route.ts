import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { getJob, jobAction } from "@/modules/labels/service";

/** GET /api/v1/labels/jobs/{id} */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await getJob(ctx, id)));

/** POST /api/v1/labels/jobs/{id} – { action: "CONFIRM" | "CANCEL" } */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await jobAction(ctx, id, await readJson(req))));
