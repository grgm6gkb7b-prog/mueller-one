import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { getSupplierReturn, updateSupplierReturn } from "@/modules/returns/supplier";

/** GET /api/v1/supplier-returns/{id} */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await getSupplierReturn(ctx, id)));

/** PATCH /api/v1/supplier-returns/{id} – Kopfdaten (optimistische Sperre über version) */
export const PATCH = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await updateSupplierReturn(ctx, id, await readJson(req))));
