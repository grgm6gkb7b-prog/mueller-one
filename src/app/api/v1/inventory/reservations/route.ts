import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { createReservation, listReservations } from "@/modules/inventory/reservations";

/** Idempotenzschlüssel aus Body oder Header "Idempotency-Key" */
async function bodyWithKey(req: Request) {
  const body = (await readJson(req)) as Record<string, unknown> | null;
  const header = req.headers.get("Idempotency-Key");
  return body && typeof body === "object" && !body.idempotencyKey && header ? { ...body, idempotencyKey: header } : body;
}

/** GET /api/v1/inventory/reservations?status=ACTIVE|CLOSED|ALL&productId= */
export const GET = withAuth(async (req, ctx) => {
  const sp = new URL(req.url).searchParams;
  return NextResponse.json(await listReservations(ctx, { status: sp.get("status") ?? undefined, productId: sp.get("productId") ?? undefined }));
});

/** POST /api/v1/inventory/reservations – Ware reservieren (idempotent) */
export const POST = withAuth(async (req, ctx) => {
  const r = await createReservation(ctx, await bodyWithKey(req));
  return NextResponse.json(r, { status: r.replayed ? 200 : 201 });
});
