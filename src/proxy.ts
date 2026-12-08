import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Optimistische Prüfung: ohne Sitzungs-Cookie direkt zur Anmeldung umleiten.
 * Die eigentliche Prüfung (Sitzung gültig, Benutzer aktiv, Rechte) erfolgt serverseitig
 * in Layout, Seiten und API-Endpunkten.
 */
export function proxy(request: NextRequest) {
  if (!getSessionCookie(request)) {
    const url = new URL("/login", request.url);
    const next = request.nextUrl.pathname + request.nextUrl.search;
    if (next !== "/") url.searchParams.set("next", next);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  // API-Routen antworten selbst mit 401; statische Dateien und die Anmeldeseite sind ausgenommen.
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|login).*)"],
};
