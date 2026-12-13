import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { submitInvoice } from "@/modules/purchasing/invoices";

/** POST /api/v1/supplier-invoices/{id}/submit – abschließen und abgleichen (ohne Abweichung sofort freigegeben) */
export const POST = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await submitInvoice(ctx, id)));
