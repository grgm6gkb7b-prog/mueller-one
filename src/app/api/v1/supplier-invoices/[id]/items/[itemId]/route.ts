import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { removeInvoiceItem, updateInvoiceItem } from "@/modules/purchasing/invoices";

/** PATCH /api/v1/supplier-invoices/{id}/items/{itemId} – Menge und Preis (nur in Erfassung) */
export const PATCH = withAuth<{ id: string; itemId: string }>(async (req, ctx, { id, itemId }) => NextResponse.json(await updateInvoiceItem(ctx, id, itemId, await readJson(req))));

/** DELETE /api/v1/supplier-invoices/{id}/items/{itemId} */
export const DELETE = withAuth<{ id: string; itemId: string }>(async (_req, ctx, { id, itemId }) => NextResponse.json(await removeInvoiceItem(ctx, id, itemId)));
