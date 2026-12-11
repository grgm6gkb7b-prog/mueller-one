import { hashPassword } from "better-auth/crypto";
import { randomUUID } from "node:crypto";
import { db } from "../db";
import { ALL_PERMISSIONS, MFA_ALWAYS_REQUIRED_ROLES, PERMISSIONS, SYSTEM_ROLES } from "../authz/permissions";

/**
 * Einrichtung von Rechten, Rollen und Benutzern. Genutzt von Seed, Tests und künftig
 * der Benutzerverwaltung. Rechte und Systemrollen werden aus src/server/authz/permissions.ts abgeglichen.
 */
export async function ensurePermissions() {
  for (const [key, def] of Object.entries(PERMISSIONS)) {
    await db.permission.upsert({
      where: { key },
      create: { key, module: def.module, description: def.description },
      update: { module: def.module, description: def.description },
    });
  }
}

/** Legt die Systemrollen einer Organisation an bzw. gleicht ihre Rechte ab. */
export async function ensureRoles(organizationId: string) {
  const permissions = await db.permission.findMany({ where: { key: { in: ALL_PERMISSIONS } } });
  const byKey = new Map(permissions.map((p) => [p.key, p.id]));
  for (const role of SYSTEM_ROLES) {
    const r = await db.role.upsert({
      where: { organizationId_key: { organizationId, key: role.key } },
      create: { organizationId, key: role.key, name: role.name, description: role.description, isSystem: true, requiresMfa: role.requiresMfa ?? false },
      // Die MFA-Pflicht legt danach die Administration fest; nur ADMIN bleibt immer pflichtig.
      update: { name: role.name, description: role.description, ...(MFA_ALWAYS_REQUIRED_ROLES.includes(role.key) ? { requiresMfa: true } : {}) },
    });
    await db.rolePermission.deleteMany({ where: { roleId: r.id } });
    await db.rolePermission.createMany({ data: role.permissions.map((p) => ({ roleId: r.id, permissionId: byKey.get(p)! })) });
  }
}

export async function createUser(organizationId: string, email: string, name: string, password: string, roleKeys: string[]) {
  const id = randomUUID();
  await db.user.create({ data: { id, email, name, emailVerified: true, organizationId } });
  await db.account.create({
    data: { id: randomUUID(), accountId: id, providerId: "credential", userId: id, password: await hashPassword(password) },
  });
  const roles = await db.role.findMany({ where: { organizationId, key: { in: roleKeys } } });
  await db.userRole.createMany({ data: roles.map((r) => ({ userId: id, roleId: r.id })) });
  return id;
}

