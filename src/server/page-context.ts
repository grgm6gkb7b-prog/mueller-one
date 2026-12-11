import "server-only";
import { redirect } from "next/navigation";
import { getCurrentContext, type AuthContext } from "./authz/context";

/**
 * Für Seiten: liefert den Kontext oder leitet zur Anmeldung um. Offene Pflichtschritte
 * (Startpasswort ändern, Zwei-Faktor einrichten) leiten auf „Mein Konto“.
 */
export async function pageContext(opts: { allowSetup?: boolean } = {}): Promise<AuthContext> {
  const ctx = await getCurrentContext();
  if (!ctx) redirect("/login");
  if (ctx.setupStep && !opts.allowSetup) redirect("/account");
  return ctx;
}
