import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { cancelInvoice } from "@/modules/purchasing/invoices";

/** POST /api/v1/supplier-invoices/{id}/cancel – stornieren (mit Grund) */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await cancelInvoice(ctx, id, await readJson(req))));
