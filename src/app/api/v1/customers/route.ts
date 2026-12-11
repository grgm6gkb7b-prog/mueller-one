import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { createCustomer, listCustomers } from "@/modules/sales/customers";

/** GET /api/v1/customers?q=&status=ACTIVE|INACTIVE|ALL&limit= */
export const GET = withAuth(async (req, ctx) => NextResponse.json({ items: await listCustomers(ctx, Object.fromEntries(new URL(req.url).searchParams)) }));

/** POST /api/v1/customers – Kunden anlegen (Kundennummer wird vergeben) */
export const POST = withAuth(async (req, ctx) => NextResponse.json(await createCustomer(ctx, await readJson(req)), { status: 201 }));
