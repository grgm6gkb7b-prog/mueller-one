import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { getUser, updateUser } from "@/modules/users/service";

/** GET /api/v1/users/{id} – Benutzer mit Änderungsverlauf */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await getUser(ctx, id)));

/** PATCH /api/v1/users/{id} – Name, Rollen, sperren/entsperren */
export const PATCH = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await updateUser(ctx, id, await readJson(req))));
