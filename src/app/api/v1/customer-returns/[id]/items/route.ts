import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { addCustomerReturnItem } from "@/modules/returns/customer";

/** POST /api/v1/customer-returns/{id}/items – Position hinzufügen (nur in Erfassung) */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await addCustomerReturnItem(ctx, id, await readJson(req)), { status: 201 }));
