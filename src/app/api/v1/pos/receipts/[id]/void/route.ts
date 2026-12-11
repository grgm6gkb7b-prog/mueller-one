import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { voidReceipt } from "@/modules/pos/service";

/** POST /api/v1/pos/receipts/{id}/void – offenen Bon abbrechen */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await voidReceipt(ctx, id, await readJson(req))));
