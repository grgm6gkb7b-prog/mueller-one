import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { createSupplierReturn, listSupplierReturns } from "@/modules/returns/supplier";

/** GET /api/v1/supplier-returns?status=&q= – Lieferantenretouren mit Zählern je Status */
export const GET = withAuth(async (req, ctx) => NextResponse.json(await listSupplierReturns(ctx, Object.fromEntries(new URL(req.url).searchParams))));

/** POST /api/v1/supplier-returns – Lieferantenretoure anlegen */
export const POST = withAuth(async (req, ctx) => NextResponse.json(await createSupplierReturn(ctx, await readJson(req)), { status: 201 }));
