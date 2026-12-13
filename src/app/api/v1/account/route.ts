import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { getAccount } from "@/modules/users/service";

/** GET /api/v1/account – eigenes Konto inkl. offener Pflichtschritte (auch vor deren Erledigung erreichbar) */
export const GET = withAuth(async (_req, ctx) => NextResponse.json({ ...(await getAccount(ctx)), setupStep: ctx.setupStep ?? null }), { allowSetup: true });
