import { randomUUID } from "node:crypto";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { MFA_ALWAYS_REQUIRED_ROLES } from "@/server/authz/permissions";
import { ConflictError, NotFoundError, ValidationError } from "@/server/errors";
import { isUuid, parse, type InventoryContext } from "@/modules/inventory/context";
import { ownPasswordSchema, passwordResetSchema, roleMfaSchema, userCreateSchema, userUpdateSchema } from "./schema";

/**
 * Benutzerverwaltung: Benutzer anlegen, Rollen zuweisen, sperren, Startpasswort und
 * Zwei-Faktor zurücksetzen, MFA-Pflicht je Rolle. Jede Änderung steht im Audit Log.
 *
 * Schutzregeln:
 * - Niemand sperrt sich selbst oder nimmt sich selbst die Benutzerverwaltung.
 * - Es bleibt immer mindestens ein aktiver Benutzer mit `admin.manage` (unter Sperre geprüft).
 * - Sperren, Passwort- und MFA-Reset beenden alle Sitzungen des Benutzers.
 * - Startpasswörter müssen bei der nächsten Anmeldung geändert werden.
 */

type Tx = Prisma.TransactionClient;
type Ctx = InventoryContext;

const ADMIN_PERMISSION = "admin.manage";

const userInclude = {
  roles: { include: { role: { select: { id: true, key: true, name: true, requiresMfa: true, organizationId: true } } } },
} satisfies Prisma.UserInclude;
type UserRow = Prisma.UserGetPayload<{ include: typeof userInclude }>;

export type UserSummary = {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  roles: { id: string; key: string; name: string }[];
  mfaRequired: boolean;
  twoFactorEnabled: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
};

function toSummary(u: UserRow): UserSummary {
  const roles = u.roles.filter((r) => r.role.organizationId === u.organizationId);
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    isActive: u.isActive,
    roles: roles.map((r) => ({ id: r.role.id, key: r.role.key, name: r.role.name })).sort((a, b) => a.name.localeCompare(b.name, "de")),
    mfaRequired: roles.some((r) => r.role.requiresMfa),
    twoFactorEnabled: u.twoFactorEnabled,
    mustChangePassword: u.mustChangePassword,
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    createdAt: u.createdAt.toISOString(),
  };
}

const audit = (tx: Tx, ctx: Ctx, entityType: string, entityId: string, action: string, changes: Record<string, unknown>) =>
  tx.auditLog.create({ data: { organizationId: ctx.organizationId, entityType, entityId, action, changes: changes as Prisma.InputJsonValue, userId: ctx.userId, userName: ctx.userName } });

async function loadUser(client: Tx | typeof db, ctx: Ctx, id: string): Promise<UserRow> {
  const u = await client.user.findFirst({ where: { id, organizationId: ctx.organizationId }, include: userInclude });
  if (!u) throw new NotFoundError("Der Benutzer wurde nicht gefunden.");
  return u;
}

async function lockAdmins(tx: Tx, organizationId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"user-admin:" + organizationId}))`;
}

/** Anzahl aktiver Benutzer mit Benutzerverwaltung, optional ohne einen Benutzer */
async function countActiveAdmins(tx: Tx, organizationId: string, excludeUserId?: string): Promise<number> {
  return tx.user.count({
    where: {
      organizationId,
      isActive: true,
      ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
      roles: { some: { role: { organizationId, permissions: { some: { permission: { key: ADMIN_PERMISSION } } } } } },
    },
  });
}

async function resolveRoles(tx: Tx, ctx: Ctx, roleIds: string[]) {
  const unique = [...new Set(roleIds)];
  const roles = await tx.role.findMany({
    where: { organizationId: ctx.organizationId, id: { in: unique } },
    include: { permissions: { include: { permission: { select: { key: true } } } } },
  });
  if (roles.length !== unique.length) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { roleIds: ["Mindestens eine Rolle ist unbekannt."] });
  return roles;
}

// ─── Lesen ───────────────────────────────────────────────────

export async function listUsers(ctx: Ctx, query: { q?: string; status?: "active" | "inactive" } = {}): Promise<UserSummary[]> {
  requirePermission(ctx, "admin.users");
  const q = query.q?.trim();
  const users = await db.user.findMany({
    where: {
      organizationId: ctx.organizationId,
      ...(query.status ? { isActive: query.status === "active" } : {}),
      ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }] } : {}),
    },
    include: userInclude,
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
  });
  return users.map(toSummary);
}

export async function getUser(ctx: Ctx, id: string): Promise<UserSummary & { history: { id: string; action: string; changes: unknown; userName: string | null; createdAt: string }[] }> {
  requirePermission(ctx, "admin.users");
  const u = await loadUser(db, ctx, id);
  const logs = await db.auditLog.findMany({
    where: { organizationId: ctx.organizationId, entityType: "User", entityId: id },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return {
    ...toSummary(u),
    history: logs.map((l) => ({ id: l.id, action: l.action, changes: l.changes, userName: l.userName, createdAt: l.createdAt.toISOString() })),
  };
}

export type RoleSummary = { id: string; key: string; name: string; description: string | null; requiresMfa: boolean; mfaLocked: boolean; userCount: number };

export async function listRoles(ctx: Ctx): Promise<RoleSummary[]> {
  requirePermission(ctx, "admin.users");
  const roles = await db.role.findMany({
    where: { organizationId: ctx.organizationId },
    include: { _count: { select: { users: { where: { user: { isActive: true } } } } } },
    orderBy: { name: "asc" },
  });
  return roles.map((r) => ({
    id: r.id,
    key: r.key,
    name: r.name,
    description: r.description,
    requiresMfa: r.requiresMfa,
    mfaLocked: MFA_ALWAYS_REQUIRED_ROLES.includes(r.key),
    userCount: r._count.users,
  }));
}

// ─── Ändern ──────────────────────────────────────────────────

export async function createUser(ctx: Ctx, input: unknown): Promise<UserSummary> {
  requirePermission(ctx, "admin.manage");
  const v = parse(userCreateSchema, input);
  const hash = await hashPassword(v.password);
  try {
    const id = await db.$transaction(async (tx) => {
      const roles = await resolveRoles(tx, ctx, v.roleIds);
      if (await tx.user.findUnique({ where: { email: v.email }, select: { id: true } })) {
        throw new ConflictError(`Die E-Mail-Adresse ${v.email} ist bereits vergeben.`);
      }
      const id = randomUUID();
      await tx.user.create({ data: { id, name: v.name, email: v.email, emailVerified: true, organizationId: ctx.organizationId, mustChangePassword: true } });
      await tx.account.create({ data: { id: randomUUID(), accountId: id, providerId: "credential", userId: id, password: hash } });
      await tx.userRole.createMany({ data: roles.map((r) => ({ userId: id, roleId: r.id })) });
      await audit(tx, ctx, "User", id, "CREATE", { name: v.name, email: v.email, roles: roles.map((r) => r.key).sort() });
      return id;
    });
    return toSummary(await loadUser(db, ctx, id));
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new ConflictError(`Die E-Mail-Adresse ${v.email} ist bereits vergeben.`);
    throw e;
  }
}

export async function updateUser(ctx: Ctx, id: string, input: unknown): Promise<UserSummary> {
  requirePermission(ctx, "admin.manage");
  const v = parse(userUpdateSchema, input);
  await db.$transaction(async (tx) => {
    await lockAdmins(tx, ctx.organizationId);
    const u = await loadUser(tx, ctx, id);
    const changes: Record<string, { old: unknown; new: unknown }> = {};
    const self = u.id === ctx.userId;

    if (v.isActive === false && self) throw new ConflictError("Sie können Ihr eigenes Konto nicht sperren.");

    let newRoles: Awaited<ReturnType<typeof resolveRoles>> | null = null;
    if (v.roleIds) {
      newRoles = await resolveRoles(tx, ctx, v.roleIds);
      const oldKeys = u.roles.map((r) => r.role.key).sort();
      const newKeys = newRoles.map((r) => r.key).sort();
      if (oldKeys.join() !== newKeys.join()) changes.roles = { old: oldKeys, new: newKeys };
      else newRoles = null;
    }
    if (self && newRoles && !newRoles.some((r) => r.permissions.some((p) => p.permission.key === ADMIN_PERMISSION))) {
      throw new ConflictError("Sie können sich nicht selbst die Benutzerverwaltung entziehen.");
    }
    if (v.name !== undefined && v.name !== u.name) changes.name = { old: u.name, new: v.name };
    if (v.isActive !== undefined && v.isActive !== u.isActive) changes.isActive = { old: u.isActive, new: v.isActive };
    if (!Object.keys(changes).length) return;

    if (changes.roles) {
      await tx.userRole.deleteMany({ where: { userId: id } });
      await tx.userRole.createMany({ data: newRoles!.map((r) => ({ userId: id, roleId: r.id })) });
    }
    await tx.user.update({ where: { id }, data: { ...(changes.name ? { name: v.name } : {}), ...(changes.isActive ? { isActive: v.isActive } : {}) } });

    // Mindestens ein aktiver Administrator muss bleiben (nach der Änderung geprüft)
    if ((changes.roles || changes.isActive) && (await countActiveAdmins(tx, ctx.organizationId)) === 0) {
      throw new ConflictError("Mindestens ein aktiver Benutzer mit Benutzerverwaltung muss erhalten bleiben.");
    }
    if (changes.isActive && v.isActive === false) await tx.session.deleteMany({ where: { userId: id } });
    await audit(tx, ctx, "User", id, changes.isActive ? (v.isActive ? "UNLOCK" : "LOCK") : "UPDATE", changes);
  });
  return toSummary(await loadUser(db, ctx, id));
}

/** Setzt ein neues Startpasswort; der Benutzer muss es bei der nächsten Anmeldung ändern. */
export async function resetPassword(ctx: Ctx, id: string, input: unknown): Promise<UserSummary> {
  requirePermission(ctx, "admin.manage");
  const v = parse(passwordResetSchema, input);
  const hash = await hashPassword(v.password);
  await db.$transaction(async (tx) => {
    const u = await loadUser(tx, ctx, id);
    if (v.password.toLowerCase() === u.email) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { password: ["Das Passwort darf nicht der E-Mail-Adresse entsprechen."] });
    const updated = await tx.account.updateMany({ where: { userId: id, providerId: "credential" }, data: { password: hash } });
    if (!updated.count) await tx.account.create({ data: { id: randomUUID(), accountId: id, providerId: "credential", userId: id, password: hash } });
    await tx.user.update({ where: { id }, data: { mustChangePassword: true } });
    await tx.session.deleteMany({ where: { userId: id } });
    await audit(tx, ctx, "User", id, "PASSWORD_RESET", {});
  });
  return toSummary(await loadUser(db, ctx, id));
}

/** Entfernt die Zwei-Faktor-Einrichtung (z. B. verlorenes Telefon); bei Pflichtrollen wird sie bei der nächsten Anmeldung neu verlangt. */
export async function resetMfa(ctx: Ctx, id: string): Promise<UserSummary> {
  requirePermission(ctx, "admin.manage");
  await db.$transaction(async (tx) => {
    const u = await loadUser(tx, ctx, id);
    if (u.id === ctx.userId) throw new ConflictError("Ihre eigene Zwei-Faktor-Anmeldung setzt eine andere Person mit Benutzerverwaltung zurück.");
    await tx.twoFactor.deleteMany({ where: { userId: id } });
    await tx.user.update({ where: { id }, data: { twoFactorEnabled: false } });
    await tx.session.deleteMany({ where: { userId: id } });
    await audit(tx, ctx, "User", id, "MFA_RESET", { twoFactorEnabled: { old: u.twoFactorEnabled, new: false } });
  });
  return toSummary(await loadUser(db, ctx, id));
}

export async function setRoleMfa(ctx: Ctx, roleId: string, input: unknown): Promise<RoleSummary> {
  requirePermission(ctx, "admin.manage");
  const v = parse(roleMfaSchema, input);
  if (!isUuid(roleId)) throw new NotFoundError("Die Rolle wurde nicht gefunden.");
  await db.$transaction(async (tx) => {
    const r = await tx.role.findFirst({ where: { id: roleId, organizationId: ctx.organizationId } });
    if (!r) throw new NotFoundError("Die Rolle wurde nicht gefunden.");
    if (!v.requiresMfa && MFA_ALWAYS_REQUIRED_ROLES.includes(r.key)) throw new ConflictError(`Für die Rolle „${r.name}“ ist die Zwei-Faktor-Anmeldung immer Pflicht.`);
    if (r.requiresMfa === v.requiresMfa) return;
    await tx.role.update({ where: { id: r.id }, data: { requiresMfa: v.requiresMfa } });
    await audit(tx, ctx, "Role", r.id, "UPDATE", { requiresMfa: { old: r.requiresMfa, new: v.requiresMfa } });
  });
  return (await listRoles(ctx)).find((r) => r.id === roleId)!;
}

// ─── Eigenes Konto ───────────────────────────────────────────

export type AccountInfo = {
  name: string;
  email: string;
  roles: string[];
  mfaRequired: boolean;
  twoFactorEnabled: boolean;
  mustChangePassword: boolean;
  backupCodesLeft: number | null;
};

export async function getAccount(ctx: Pick<Ctx, "userId" | "organizationId">): Promise<AccountInfo> {
  const u = await db.user.findFirst({ where: { id: ctx.userId, organizationId: ctx.organizationId }, include: userInclude });
  if (!u) throw new NotFoundError();
  const s = toSummary(u);
  return { name: s.name, email: s.email, roles: s.roles.map((r) => r.name), mfaRequired: s.mfaRequired, twoFactorEnabled: s.twoFactorEnabled, mustChangePassword: s.mustChangePassword, backupCodesLeft: null };
}

/**
 * Eigenes Passwort ändern (auch Pflichtwechsel des Startpassworts). Beendet alle anderen Sitzungen.
 * Kein besonderes Recht nötig: jeder angemeldete Benutzer darf sein Passwort ändern.
 */
export async function changeOwnPassword(ctx: Pick<Ctx, "userId" | "userName" | "organizationId">, input: unknown, currentSessionId?: string): Promise<void> {
  const v = parse(ownPasswordSchema, input);
  const account = await db.account.findFirst({ where: { userId: ctx.userId, providerId: "credential", user: { organizationId: ctx.organizationId } }, include: { user: { select: { email: true } } } });
  if (!account?.password || !(await verifyPassword({ hash: account.password, password: v.currentPassword }))) {
    throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { currentPassword: ["Das bisherige Passwort ist nicht korrekt."] });
  }
  if (v.newPassword.toLowerCase() === account.user.email) {
    throw new ValidationError("Bitte prüfen Sie die markierten Felder.", { newPassword: ["Das Passwort darf nicht der E-Mail-Adresse entsprechen."] });
  }
  const hash = await hashPassword(v.newPassword);
  await db.$transaction(async (tx) => {
    await tx.account.update({ where: { id: account.id }, data: { password: hash } });
    await tx.user.update({ where: { id: ctx.userId }, data: { mustChangePassword: false } });
    await tx.session.deleteMany({ where: { userId: ctx.userId, ...(currentSessionId ? { id: { not: currentSessionId } } : {}) } });
    await tx.auditLog.create({ data: { organizationId: ctx.organizationId, entityType: "User", entityId: ctx.userId, action: "PASSWORD_CHANGE", changes: {}, userId: ctx.userId, userName: ctx.userName } });
  });
}
