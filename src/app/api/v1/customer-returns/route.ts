import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { createCustomerReturn, listCustomerReturns } from "@/modules/returns/customer";

/** GET /api/v1/customer-returns?status=&q= – Kundenretouren mit Zählern je Status */
export const GET = withAuth(async (req, ctx) => NextResponse.json(await listCustomerReturns(ctx, Object.fromEntries(new URL(req.url).searchParams))));

/** POST /api/v1/customer-returns – Kundenretoure anlegen */
export const POST = withAuth(async (req, ctx) => NextResponse.json(await createCustomerReturn(ctx, await readJson(req)), { status: 201 }));
