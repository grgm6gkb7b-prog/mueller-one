import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { reopenSalesOrder } from "@/modules/sales/orders";

/** POST /api/v1/customer-orders/{id}/reopen – bestätigten Auftrag ohne Ausgabe zur Bearbeitung öffnen (Reservierungen werden aufgelöst) */
export const POST = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await reopenSalesOrder(ctx, id)));
