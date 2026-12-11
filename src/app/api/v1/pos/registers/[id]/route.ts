import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { getTerminal, updateRegister } from "@/modules/pos/service";

/** GET /api/v1/pos/registers/{id} – Kassenansicht: Kasse, offene Schicht, Bon in Erfassung */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await getTerminal(ctx, id)));

/** PATCH /api/v1/pos/registers/{id} – Name, Lagerplatz, aktiv */
export const PATCH = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await updateRegister(ctx, id, await readJson(req))));
