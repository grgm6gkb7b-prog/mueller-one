import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { removeReceiptLine, updateReceiptLine } from "@/modules/pos/service";

/** PATCH /api/v1/pos/receipts/{id}/lines/{lineId} – Menge und Rabatt einer Artikelposition (nur offener Bon) */
export const PATCH = withAuth<{ id: string; lineId: string }>(async (req, ctx, { id, lineId }) => NextResponse.json(await updateReceiptLine(ctx, id, lineId, await readJson(req))));

/** DELETE /api/v1/pos/receipts/{id}/lines/{lineId} – Position entfernen (nur offener Bon) */
export const DELETE = withAuth<{ id: string; lineId: string }>(async (_req, ctx, { id, lineId }) => NextResponse.json(await removeReceiptLine(ctx, id, lineId)));
