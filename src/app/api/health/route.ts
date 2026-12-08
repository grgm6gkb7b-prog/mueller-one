import { NextResponse } from "next/server";
import { db } from "@/server/db";

/** Health-Check für Container-Orchestrierung und Monitoring (ohne Authentifizierung, ohne Daten). */
export async function GET() {
  try {
    await db.$queryRaw`SELECT 1`;
    return NextResponse.json({ status: "ok", database: "ok" });
  } catch {
    return NextResponse.json({ status: "error", database: "unreachable" }, { status: 503 });
  }
}
