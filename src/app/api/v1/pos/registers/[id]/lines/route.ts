import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { addToReceipt } from "@/modules/pos/service";

/** POST /api/v1/pos/registers/{id}/lines – Artikel, Kundenauftrag oder Kundenretoure auf den offenen Bon legen */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await addToReceipt(ctx, id, await readJson(req))));
