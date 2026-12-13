import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { decideInvoice } from "@/modules/purchasing/invoices";

/** POST /api/v1/supplier-invoices/{id}/decision – freigeben trotz Abweichung oder beanstanden (Vier-Augen-Prinzip) */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await decideInvoice(ctx, id, await readJson(req))));
