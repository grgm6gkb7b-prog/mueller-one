import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { getCustomerReturn, updateCustomerReturn } from "@/modules/returns/customer";

/** GET /api/v1/customer-returns/{id} */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await getCustomerReturn(ctx, id)));

/** PATCH /api/v1/customer-returns/{id} – Kopfdaten (optimistische Sperre über version) */
export const PATCH = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await updateCustomerReturn(ctx, id, await readJson(req))));
