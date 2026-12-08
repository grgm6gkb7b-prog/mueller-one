import "server-only";
import { redirect } from "next/navigation";
import { getCurrentContext, type AuthContext } from "./authz/context";

/** Für Seiten: liefert den Kontext oder leitet zur Anmeldung um. */
export async function pageContext(): Promise<AuthContext> {
  const ctx = await getCurrentContext();
  if (!ctx) redirect("/login");
  return ctx;
}
