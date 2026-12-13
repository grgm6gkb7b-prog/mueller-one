import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { addInvoiceItem } from "@/modules/purchasing/invoices";

/** POST /api/v1/supplier-invoices/{id}/items – Position hinzufügen (nicht bestellte Artikel werden markiert) */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await addInvoiceItem(ctx, id, await readJson(req)), { status: 201 }));
