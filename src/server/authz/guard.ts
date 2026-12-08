import { ForbiddenError } from "../errors";
import { PERMISSIONS, type PermissionKey } from "./permissions";

/**
 * Sicherheitskontext einer Anfrage. Jede fachliche Serverfunktion erhält diesen Kontext
 * und prüft damit Berechtigung und Organisationszugehörigkeit (Mandantentrennung).
 */
export type AuthContext = {
  userId: string;
  userName: string;
  email: string;
  organizationId: string;
  organizationName: string;
  isDemoOrganization: boolean;
  roles: { key: string; name: string }[];
  permissions: ReadonlySet<PermissionKey>;
};

export function hasPermission(ctx: Pick<AuthContext, "permissions">, permission: PermissionKey): boolean {
  return ctx.permissions.has(permission);
}

export function requirePermission(ctx: Pick<AuthContext, "permissions">, permission: PermissionKey): void {
  if (!ctx.permissions.has(permission)) {
    throw new ForbiddenError(
      `Für diese Aktion fehlt Ihnen die Berechtigung „${PERMISSIONS[permission].description}“.`,
    );
  }
}
