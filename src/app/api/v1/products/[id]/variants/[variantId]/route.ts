import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { removeVariant, updateVariant } from "@/modules/products/relations";

/** PATCH /api/v1/products/{id}/variants/{variantId} – Merkmale ändern */
export const PATCH = withAuth<{ id: string; variantId: string }>(async (req, ctx, { id, variantId }) => NextResponse.json(await updateVariant(ctx, id, variantId, await readJson(req))));

/** DELETE /api/v1/products/{id}/variants/{variantId} – Zuordnung lösen (der Artikel bleibt bestehen) */
export const DELETE = withAuth<{ id: string; variantId: string }>(async (_req, ctx, { id, variantId }) => NextResponse.json(await removeVariant(ctx, id, variantId)));
