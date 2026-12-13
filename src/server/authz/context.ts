import "server-only";
import { headers as nextHeaders } from "next/headers";
import { cache } from "react";
import { auth } from "../auth";
import { db } from "../db";
import { AccountSetupRequiredError, UnauthorizedError } from "../errors";
import { accountSetupStep, type AuthContext } from "./guard";
import { PERMISSIONS, type PermissionKey } from "./permissions";

export { hasPermission, requirePermission, type AuthContext } from "./guard";

/** Lädt Benutzer, Rollen und Rechte aus der Datenbank (Rechte sind nicht im Cookie gespeichert). */
export async function loadAuthContext(userId: string): Promise<AuthContext | null> {
  const user = await db.user.findUnique({
    where: { id: userId },
    include: {
      organization: true,
      roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
    },
  });
  if (!user || !user.isActive) return null;

  const permissions = new Set<PermissionKey>();
  let mfaRequired = false;
  for (const userRole of user.roles) {
    // Rollen einer fremden Organisation werden ignoriert (Defense in Depth)
    if (userRole.role.organizationId !== user.organizationId) continue;
    if (userRole.role.requiresMfa) mfaRequired = true;
    for (const rp of userRole.role.permissions) {
      if (rp.permission.key in PERMISSIONS) permissions.add(rp.permission.key as PermissionKey);
    }
  }

  return {
    userId: user.id,
    userName: user.name,
    email: user.email,
    organizationId: user.organizationId,
    organizationName: user.organization.name,
    isDemoOrganization: user.organization.isDemo,
    roles: user.roles.map((r) => ({ key: r.role.key, name: r.role.name })),
    permissions,
    mfaRequired,
    mfaEnabled: user.twoFactorEnabled,
    setupStep: accountSetupStep(user, mfaRequired),
  };
}

/** Ermittelt den Kontext aus den Request-Headern (Session-Cookie). */
export async function getAuthContextFromHeaders(headers: Headers): Promise<AuthContext | null> {
  const session = await auth.api.getSession({ headers });
  if (!session) return null;
  return loadAuthContext(session.user.id);
}

/** Für Server Components: einmal pro Request ermittelt. */
export const getCurrentContext = cache(async (): Promise<AuthContext | null> => {
  return getAuthContextFromHeaders(await nextHeaders());
});

/**
 * Für REST-Endpunkte. Solange das Startpasswort nicht geändert oder die verlangte
 * Zwei-Faktor-Anmeldung nicht eingerichtet ist, ist nur „Mein Konto“ erreichbar.
 */
export async function requireAuth(headers: Headers, opts: { allowSetup?: boolean } = {}): Promise<AuthContext> {
  const ctx = await getAuthContextFromHeaders(headers);
  if (!ctx) throw new UnauthorizedError();
  if (ctx.setupStep && !opts.allowSetup) throw new AccountSetupRequiredError(ctx.setupStep);
  return ctx;
}
