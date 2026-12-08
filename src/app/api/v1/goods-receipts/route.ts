import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { createReceipt, listReceipts } from "@/modules/receiving/service";

/** GET /api/v1/goods-receipts?status=DRAFT|POSTED|CANCELLED|ALL */
export const GET = withAuth(async (req, ctx) => NextResponse.json(await listReceipts(ctx, { status: new URL(req.url).searchParams.get("status") ?? undefined })));

/** POST /api/v1/goods-receipts – Wareneingang zu einem Lieferschein anlegen */
export const POST = withAuth(async (req, ctx) => NextResponse.json(await createReceipt(ctx, await readJson(req)), { status: 201 }));
