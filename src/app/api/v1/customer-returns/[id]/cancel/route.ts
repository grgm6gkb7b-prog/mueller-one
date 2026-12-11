import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { cancelCustomerReturn } from "@/modules/returns/customer";

/** POST /api/v1/customer-returns/{id}/cancel – Entwurf verwerfen (mit Grund) */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await cancelCustomerReturn(ctx, id, await readJson(req))));
