import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { getInvoice, updateInvoice } from "@/modules/purchasing/invoices";

/** GET /api/v1/supplier-invoices/{id} – Rechnung mit Abgleich gegen Bestellung und Lieferung */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await getInvoice(ctx, id)));

/** PATCH /api/v1/supplier-invoices/{id} – Kopfdaten (nur in Erfassung) */
export const PATCH = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await updateInvoice(ctx, id, await readJson(req))));
