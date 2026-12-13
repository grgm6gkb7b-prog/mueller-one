import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { reopenInvoice } from "@/modules/purchasing/invoices";

/** POST /api/v1/supplier-invoices/{id}/reopen – wieder bearbeiten */
export const POST = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await reopenInvoice(ctx, id)));
