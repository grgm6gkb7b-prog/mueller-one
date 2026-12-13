import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { listRoles } from "@/modules/users/service";

/** GET /api/v1/roles – Rollen mit MFA-Pflicht und Anzahl aktiver Benutzer */
export const GET = withAuth(async (_req, ctx) => NextResponse.json(await listRoles(ctx)));
