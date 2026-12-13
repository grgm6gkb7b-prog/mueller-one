import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { previewDsfinvk } from "@/modules/pos/dsfinvk/service";

/** GET /api/v1/pos/exports/dsfinvk/preview?from=&to=[&registerId=] – Tagesabschlüsse und Bons im Zeitraum */
export const GET = withAuth(async (req, ctx) => NextResponse.json(await previewDsfinvk(ctx, Object.fromEntries(new URL(req.url).searchParams))));
