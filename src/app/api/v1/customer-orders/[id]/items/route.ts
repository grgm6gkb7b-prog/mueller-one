import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { addSalesItem } from "@/modules/sales/orders";

/** POST /api/v1/customer-orders/{id}/items – Position hinzufügen (ohne Preis: aktueller Verkaufspreis) */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await addSalesItem(ctx, id, await readJson(req)), { status: 201 }));
