import { NextResponse } from "next/server";
import { auth } from "@/server/auth";
import { readJson, withAuth } from "@/server/api";
import { changeOwnPassword } from "@/modules/users/service";

/** POST /api/v1/account/password – eigenes Passwort ändern; beendet alle anderen Sitzungen */
export const POST = withAuth(
  async (req, ctx) => {
    const session = await auth.api.getSession({ headers: req.headers });
    await changeOwnPassword(ctx, await readJson(req), session?.session.id);
    return new NextResponse(null, { status: 204 });
  },
  { allowSetup: true },
);
