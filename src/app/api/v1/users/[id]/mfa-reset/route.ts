import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { resetMfa } from "@/modules/users/service";

/** POST /api/v1/users/{id}/mfa-reset – Zwei-Faktor-Einrichtung entfernen, beendet alle Sitzungen */
export const POST = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await resetMfa(ctx, id)));
