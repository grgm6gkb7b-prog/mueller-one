import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { resetPassword } from "@/modules/users/service";

/** POST /api/v1/users/{id}/password-reset – neues Startpasswort, beendet alle Sitzungen */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await resetPassword(ctx, id, await readJson(req))));
