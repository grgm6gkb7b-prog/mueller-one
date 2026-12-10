import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { createSupplier, listSuppliers } from "@/modules/purchasing/suppliers";

/** GET /api/v1/suppliers?q=&status=ACTIVE|INACTIVE|ALL */
export const GET = withAuth(async (req, ctx) => NextResponse.json(await listSuppliers(ctx, Object.fromEntries(new URL(req.url).searchParams))));

/** POST /api/v1/suppliers – Lieferant anlegen */
export const POST = withAuth(async (req, ctx) => NextResponse.json(await createSupplier(ctx, await readJson(req)), { status: 201 }));
