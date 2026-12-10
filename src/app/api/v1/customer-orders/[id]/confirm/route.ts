import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { confirmSalesOrder } from "@/modules/sales/orders";

/** POST /api/v1/customer-orders/{id}/confirm – Angebot annehmen bzw. Auftrag bestätigen; reserviert freien Bestand */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => {
  const body = (await readJson(req).catch(() => ({}))) as { version?: unknown };
  return NextResponse.json(await confirmSalesOrder(ctx, id, { version: typeof body?.version === "number" ? body.version : undefined }));
});
