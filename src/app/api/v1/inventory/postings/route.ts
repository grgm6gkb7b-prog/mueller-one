import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { createManualPosting, listPostings } from "@/modules/inventory/service";

/** Idempotenzschlüssel aus Body oder Header "Idempotency-Key" */
async function bodyWithKey(req: Request) {
  const body = (await readJson(req)) as Record<string, unknown> | null;
  const header = req.headers.get("Idempotency-Key");
  return body && typeof body === "object" && !body.idempotencyKey && header ? { ...body, idempotencyKey: header } : body;
}

/** GET /api/v1/inventory/postings – Buchungsjournal */
export const GET = withAuth(async (req, ctx) => NextResponse.json(await listPostings(ctx, Object.fromEntries(new URL(req.url).searchParams))));

/** POST /api/v1/inventory/postings – manuelle Bestandsbuchung (idempotent) */
export const POST = withAuth(async (req, ctx) => {
  const r = await createManualPosting(ctx, await bodyWithKey(req));
  return NextResponse.json(r, { status: r.replayed ? 200 : 201 });
});
