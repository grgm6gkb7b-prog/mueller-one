import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { createInvoice, listInvoices } from "@/modules/purchasing/invoices";

/** GET /api/v1/supplier-invoices?status=OPEN|DRAFT|PENDING_APPROVAL|DISPUTED|APPROVED|CANCELLED|ALL&supplierId=&q= */
export const GET = withAuth(async (req, ctx) => NextResponse.json(await listInvoices(ctx, Object.fromEntries(new URL(req.url).searchParams))));

/** POST /api/v1/supplier-invoices – Rechnung zu einer Bestellung erfassen (Positionen vorbelegt) */
export const POST = withAuth(async (req, ctx) => NextResponse.json(await createInvoice(ctx, await readJson(req)), { status: 201 }));
