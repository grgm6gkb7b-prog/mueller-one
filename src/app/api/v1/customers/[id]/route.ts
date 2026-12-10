import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { getCustomer, updateCustomer } from "@/modules/sales/customers";

/** GET /api/v1/customers/{id} */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await getCustomer(ctx, id)));

/** PATCH /api/v1/customers/{id} – ändern bzw. deaktivieren (optimistische Sperre über version) */
export const PATCH = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await updateCustomer(ctx, id, await readJson(req))));
