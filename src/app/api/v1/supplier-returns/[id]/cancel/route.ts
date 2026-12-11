import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { cancelSupplierReturn } from "@/modules/returns/supplier";

/** POST /api/v1/supplier-returns/{id}/cancel – Entwurf verwerfen (mit Grund) */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await cancelSupplierReturn(ctx, id, await readJson(req))));
