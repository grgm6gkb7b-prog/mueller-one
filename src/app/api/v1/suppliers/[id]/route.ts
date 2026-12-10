import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { getSupplier, updateSupplier } from "@/modules/purchasing/suppliers";

/** GET /api/v1/suppliers/{id} – Stammdaten, zugeordnete Artikel, letzte Bestellungen, Änderungshistorie */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await getSupplier(ctx, id)));

/** PATCH /api/v1/suppliers/{id} – Stammdaten ändern (optimistische Sperre über version) */
export const PATCH = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await updateSupplier(ctx, id, await readJson(req))));
