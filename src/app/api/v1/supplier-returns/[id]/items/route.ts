import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { addSupplierReturnItem } from "@/modules/returns/supplier";

/** POST /api/v1/supplier-returns/{id}/items – Position hinzufügen (nur in Erfassung) */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await addSupplierReturnItem(ctx, id, await readJson(req)), { status: 201 }));
