import { NextResponse } from "next/server";
import { buildOpenApiDocument } from "@/server/openapi";

/** GET /api/v1/openapi.json – maschinenlesbare API-Dokumentation */
export function GET() {
  return NextResponse.json(buildOpenApiDocument());
}
