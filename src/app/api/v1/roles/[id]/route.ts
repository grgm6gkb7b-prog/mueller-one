import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { setRoleMfa } from "@/modules/users/service";

/** PATCH /api/v1/roles/{id} – MFA-Pflicht der Rolle (ADMIN immer Pflicht) */
export const PATCH = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await setRoleMfa(ctx, id, await readJson(req))));
