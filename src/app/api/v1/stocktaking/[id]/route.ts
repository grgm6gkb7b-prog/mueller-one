import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { cancelSession, getSession } from "@/modules/stocktaking/service";

/** GET /api/v1/stocktaking/{id} – bei Blindzählung ohne Buchbestand für Zählende */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await getSession(ctx, id)));

/** DELETE /api/v1/stocktaking/{id} – Inventur abbrechen (keine Buchung, Sperre aufgehoben) */
export const DELETE = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await cancelSession(ctx, id)));
