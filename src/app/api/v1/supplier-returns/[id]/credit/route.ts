import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { creditSupplierReturn } from "@/modules/returns/supplier";

/** POST /api/v1/supplier-returns/{id}/credit – Gutschrift des Lieferanten erfassen (creditNoteNumber, creditedAmount) */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await creditSupplierReturn(ctx, id, await readJson(req))));
