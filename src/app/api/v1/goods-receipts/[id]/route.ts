import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { getReceipt, updateReceipt } from "@/modules/receiving/service";

/** GET /api/v1/goods-receipts/{id} */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await getReceipt(ctx, id)));

/** PATCH /api/v1/goods-receipts/{id} – Kopfdaten (optimistische Sperre über version) */
export const PATCH = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await updateReceipt(ctx, id, await readJson(req))));
