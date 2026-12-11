import "server-only";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { requireAuth, type AuthContext } from "./authz/context";
import { AppError, ConflictError, ValidationError } from "./errors";
import { zodToFieldErrors } from "@/modules/products/schema";

export type ApiErrorBody = {
  error: { code: string; message: string; details?: unknown };
};

export function errorResponse(error: unknown): NextResponse<ApiErrorBody> {
  if (error instanceof ZodError) {
    const ve = new ValidationError("Bitte prüfen Sie die markierten Felder.", zodToFieldErrors(error));
    return NextResponse.json({ error: { code: ve.code, message: ve.message, details: ve.details } }, { status: 422 });
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    const ce = new ConflictError("Ein Datensatz mit diesem eindeutigen Wert existiert bereits.", {
      target: error.meta?.target,
    });
    return NextResponse.json({ error: { code: ce.code, message: ce.message, details: ce.details } }, { status: 409 });
  }
  if (error instanceof AppError) {
    return NextResponse.json(
      { error: { code: error.code, message: error.message, details: error.details } },
      { status: error.status },
    );
  }
  console.error("[api] Unerwarteter Fehler", error);
  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message: "Ein unerwarteter Fehler ist aufgetreten. Bitte erneut versuchen." } },
    { status: 500 },
  );
}

/**
 * Wrapper für authentifizierte REST-Endpunkte: prüft die Sitzung, ruft den Handler auf
 * und übersetzt Fehler einheitlich. Berechtigungen prüft der fachliche Service selbst.
 */
export function withAuth<TParams = Record<string, never>>(
  handler: (req: Request, ctx: AuthContext, params: TParams) => Promise<Response>,
  opts: { allowSetup?: boolean } = {},
) {
  return async (req: Request, routeCtx: { params: Promise<TParams> }) => {
    try {
      const ctx = await requireAuth(req.headers, opts);
      const params = routeCtx?.params ? await routeCtx.params : ({} as TParams);
      return await handler(req, ctx, params);
    } catch (error) {
      return errorResponse(error);
    }
  };
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new ValidationError("Die Anfrage enthält kein gültiges JSON.");
  }
}
