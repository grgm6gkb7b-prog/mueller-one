import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { reopenOrder } from "@/modules/purchasing/orders";

/** POST /api/v1/purchase-orders/{id}/reopen – wartende Bestellung zurück in den Entwurf holen */
export const POST = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await reopenOrder(ctx, id)));
