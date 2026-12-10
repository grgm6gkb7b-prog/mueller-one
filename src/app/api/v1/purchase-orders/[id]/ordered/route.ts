import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { markOrdered } from "@/modules/purchasing/orders";

/** POST /api/v1/purchase-orders/{id}/ordered – als an den Lieferanten übermittelt kennzeichnen */
export const POST = withAuth<{ id: string }>(async (_req, ctx, { id }) => NextResponse.json(await markOrdered(ctx, id)));
