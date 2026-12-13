import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { createUser, listUsers } from "@/modules/users/service";

/** GET /api/v1/users?q=&status=active|inactive – Benutzer der Organisation */
export const GET = withAuth(async (req, ctx) => {
  const sp = new URL(req.url).searchParams;
  const status = sp.get("status");
  return NextResponse.json(await listUsers(ctx, { q: sp.get("q") ?? undefined, status: status === "active" || status === "inactive" ? status : undefined }));
});

/** POST /api/v1/users – Benutzer mit Startpasswort und Rollen anlegen */
export const POST = withAuth(async (req, ctx) => NextResponse.json(await createUser(ctx, await readJson(req)), { status: 201 }));
