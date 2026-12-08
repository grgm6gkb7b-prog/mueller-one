import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { closeReservation } from "@/modules/inventory/reservations";

/** POST /api/v1/inventory/reservations/{id} – { action: "RELEASE" | "CONSUME", reason } */
export const POST = withAuth<{ id: string }>(async (req, ctx, { id }) => NextResponse.json(await closeReservation(ctx, id, await readJson(req))));
