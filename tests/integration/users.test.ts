import { beforeEach, describe, expect, it } from "vitest";
import { verifyPassword } from "better-auth/crypto";
import { db } from "@/server/db";
import { auth } from "@/server/auth";
import { loadAuthContext } from "@/server/authz/context";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { createUser as seedUser } from "@/server/setup/organization";
import { changeOwnPassword, createUser, getUser, listRoles, listUsers, resetMfa, resetPassword, setRoleMfa, updateUser } from "@/modules/users/service";
import { createTestOrg, resetDatabase, type TestOrg } from "../support/fixtures";

const PW = "Test-Passwort-2026!";
let org: TestOrg;
let adminId: string;
let roles: Record<string, string>;
const admin = () => ({ ...org.ctx("ADMIN"), userId: adminId, userName: "Anna Admin" });

beforeEach(async () => {
  await resetDatabase();
  org = await createTestOrg();
  adminId = await seedUser(org.id, "admin@test.local", "Anna Admin", PW, ["ADMIN"]);
  roles = Object.fromEntries((await db.role.findMany({ where: { organizationId: org.id } })).map((r) => [r.key, r.id]));
});

describe("Benutzerverwaltung", () => {
  it("legt Benutzer mit Startpasswort an, protokolliert und verlangt den Passwortwechsel", async () => {
    const u = await createUser(admin(), { name: "  Vera Verkauf ", email: "Vera@Test.local", password: "Start-Passwort-1", roleIds: [roles.VERKAUF] });
    expect(u).toMatchObject({ name: "Vera Verkauf", email: "vera@test.local", isActive: true, mustChangePassword: true, mfaRequired: false, twoFactorEnabled: false });
    expect(u.roles.map((r) => r.key)).toEqual(["VERKAUF"]);
    const account = await db.account.findFirstOrThrow({ where: { userId: u.id } });
    expect(account.password).not.toContain("Start-Passwort-1");
    expect(await verifyPassword({ hash: account.password!, password: "Start-Passwort-1" })).toBe(true);
    const detail = await getUser(admin(), u.id);
    expect(detail.history[0]).toMatchObject({ action: "CREATE", userName: "Anna Admin" });

    const ctx = await loadAuthContext(u.id);
    expect(ctx?.setupStep).toBe("PASSWORD");
    await changeOwnPassword({ userId: u.id, userName: u.name, organizationId: org.id }, { currentPassword: "Start-Passwort-1", newPassword: "Eigenes-Passwort-1" });
    expect((await loadAuthContext(u.id))?.setupStep).toBeNull();
  });

  it("prüft Eingaben, doppelte E-Mail und fremde Rollen", async () => {
    await expect(createUser(admin(), { name: "X", email: "kein-mail", password: "kurz", roleIds: [] })).rejects.toBeInstanceOf(ValidationError);
    await expect(createUser(admin(), { name: "Anna 2", email: "ADMIN@test.local", password: "Start-Passwort-1", roleIds: [roles.LAGER] })).rejects.toThrow(/bereits vergeben/);
    await expect(createUser(admin(), { name: "Pass", email: "pass@test.local", password: "pass@test.local", roleIds: [roles.LAGER] })).rejects.toBeInstanceOf(ValidationError);
    const other = await createTestOrg("Fremdmarkt");
    const foreignRole = await db.role.findFirstOrThrow({ where: { organizationId: other.id, key: "ADMIN" } });
    await expect(createUser(admin(), { name: "Fremd", email: "fremd@test.local", password: "Start-Passwort-1", roleIds: [foreignRole.id] })).rejects.toBeInstanceOf(ValidationError);
    // Fremde Benutzer sind unsichtbar
    const foreignUser = await seedUser(other.id, "x@fremd.local", "Fremd", PW, ["ADMIN"]);
    await expect(getUser(admin(), foreignUser)).rejects.toBeInstanceOf(NotFoundError);
    await expect(updateUser(admin(), foreignUser, { isActive: false })).rejects.toBeInstanceOf(NotFoundError);
    expect((await listUsers(admin())).map((u) => u.email)).toEqual(["admin@test.local"]);
  });

  it("verlangt admin.manage zum Ändern, admin.users zum Lesen", async () => {
    await expect(listUsers(org.ctx("MARKTLEITUNG"))).rejects.toBeInstanceOf(ForbiddenError);
    const readOnly = { ...org.ctx("VERKAUF"), permissions: new Set(["admin.users"] as const) };
    expect(await listUsers(readOnly)).toHaveLength(1);
    await expect(createUser(readOnly, { name: "X Y", email: "x@test.local", password: "Start-Passwort-1", roleIds: [roles.LAGER] })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("sperrt, beendet Sitzungen und schützt sich selbst und den letzten Administrator", async () => {
    const u = await createUser(admin(), { name: "Lars Lager", email: "lars@test.local", password: "Start-Passwort-1", roleIds: [roles.LAGER] });
    await db.session.create({ data: { id: "s1", token: "t1", userId: u.id, expiresAt: new Date(Date.now() + 3_600_000) } });
    const locked = await updateUser(admin(), u.id, { isActive: false });
    expect(locked.isActive).toBe(false);
    expect(await db.session.count({ where: { userId: u.id } })).toBe(0);
    expect(await loadAuthContext(u.id)).toBeNull();
    expect((await getUser(admin(), u.id)).history[0].action).toBe("LOCK");
    await updateUser(admin(), u.id, { isActive: true });

    await expect(updateUser(admin(), adminId, { isActive: false })).rejects.toThrow(/eigenes Konto/);
    await expect(updateUser(admin(), adminId, { roleIds: [roles.MARKTLEITUNG] })).rejects.toThrow(/selbst die Benutzerverwaltung/);

    // Zweiter Administrator darf den ersten nicht entmachten, wenn dieser … – hier: letzter aktiver Admin
    const second = await createUser(admin(), { name: "Bert Admin", email: "bert@test.local", password: "Start-Passwort-1", roleIds: [roles.ADMIN] });
    const bert = { ...org.ctx("ADMIN"), userId: second.id, userName: "Bert Admin" };
    await updateUser(bert, adminId, { isActive: false });
    await expect(updateUser(bert, second.id, { roleIds: [roles.LAGER] })).rejects.toThrow(/selbst/);
    await updateUser(bert, adminId, { isActive: true });
    await updateUser(admin(), second.id, { roleIds: [roles.LAGER] });
    expect((await getUser(admin(), second.id)).roles.map((r) => r.key)).toEqual(["LAGER"]);
  });

  it("lässt keinen Zustand ohne aktiven Administrator zu", async () => {
    const second = await createUser(admin(), { name: "Bert Admin", email: "bert@test.local", password: "Start-Passwort-1", roleIds: [roles.ADMIN] });
    const bert = { ...org.ctx("ADMIN"), userId: second.id, userName: "Bert Admin" };
    // Bert sperrt Anna; danach ist Bert der einzige Admin. Ein Fremd-Kontext (z. B. API-Schlüssel) dürfte Bert nicht entmachten.
    await updateUser(bert, adminId, { isActive: false });
    const system = { ...org.ctx("ADMIN"), userId: "system", userName: "System" };
    await expect(updateUser(system, second.id, { isActive: false })).rejects.toThrow(/Mindestens ein aktiver Benutzer/);
    await expect(updateUser(system, second.id, { roleIds: [roles.VERKAUF] })).rejects.toThrow(/Mindestens ein aktiver Benutzer/);
    expect((await getUser(system, second.id)).isActive).toBe(true);
  });

  it("setzt Passwort und Zwei-Faktor zurück", async () => {
    const u = await createUser(admin(), { name: "Mira Markt", email: "mira@test.local", password: "Start-Passwort-1", roleIds: [roles.MARKTLEITUNG] });
    await changeOwnPassword({ userId: u.id, userName: u.name, organizationId: org.id }, { currentPassword: "Start-Passwort-1", newPassword: "Eigenes-Passwort-1" });
    await expect(changeOwnPassword({ userId: u.id, userName: u.name, organizationId: org.id }, { currentPassword: "falsch-falsch-1", newPassword: "Noch-ein-Passwort-1" })).rejects.toBeInstanceOf(ValidationError);
    expect((await loadAuthContext(u.id))?.setupStep).toBe("MFA");

    await db.twoFactor.create({ data: { id: "tf1", userId: u.id, secret: "x", backupCodes: "y" } });
    await db.user.update({ where: { id: u.id }, data: { twoFactorEnabled: true } });
    expect((await loadAuthContext(u.id))?.setupStep).toBeNull();
    await db.session.create({ data: { id: "s2", token: "t2", userId: u.id, expiresAt: new Date(Date.now() + 3_600_000) } });

    const r = await resetMfa(admin(), u.id);
    expect(r.twoFactorEnabled).toBe(false);
    expect(await db.twoFactor.count({ where: { userId: u.id } })).toBe(0);
    expect(await db.session.count({ where: { userId: u.id } })).toBe(0);
    expect((await loadAuthContext(u.id))?.setupStep).toBe("MFA");
    await expect(resetMfa(admin(), adminId)).rejects.toBeInstanceOf(ConflictError);

    const p = await resetPassword(admin(), u.id, { password: "Neues-Start-PW-1" });
    expect(p.mustChangePassword).toBe(true);
    const account = await db.account.findFirstOrThrow({ where: { userId: u.id } });
    expect(await verifyPassword({ hash: account.password!, password: "Neues-Start-PW-1" })).toBe(true);
    expect((await getUser(admin(), u.id)).history.map((h) => h.action).slice(0, 3)).toEqual(["PASSWORD_RESET", "MFA_RESET", "PASSWORD_CHANGE"]);
  });

  it("legt die MFA-Pflicht je Rolle fest, ADMIN bleibt Pflicht", async () => {
    const before = await listRoles(admin());
    expect(before.filter((r) => r.requiresMfa).map((r) => r.key).sort()).toEqual(["ADMIN", "MARKTLEITUNG"]);
    const u = await createUser(admin(), { name: "Eva Einkauf", email: "eva@test.local", password: "Start-Passwort-1", roleIds: [roles.EINKAUF] });
    await changeOwnPassword({ userId: u.id, userName: u.name, organizationId: org.id }, { currentPassword: "Start-Passwort-1", newPassword: "Eigenes-Passwort-1" });
    expect((await loadAuthContext(u.id))?.setupStep).toBeNull();
    await setRoleMfa(admin(), roles.EINKAUF, { requiresMfa: true });
    expect((await loadAuthContext(u.id))?.setupStep).toBe("MFA");
    await expect(setRoleMfa(admin(), roles.ADMIN, { requiresMfa: false })).rejects.toThrow(/immer Pflicht/);
    await expect(db.role.update({ where: { id: roles.ADMIN }, data: { requiresMfa: false } })).rejects.toThrow();
  });
});

describe("Anmeldung (Better Auth)", () => {
  it("verlangt bei eingerichteter Zwei-Faktor-Anmeldung den Code und sperrt gesperrte Konten aus", async () => {
    const ok = await auth.api.signInEmail({ body: { email: "admin@test.local", password: PW }, asResponse: true });
    expect(ok.status).toBe(200);
    expect(await db.session.count({ where: { userId: adminId } })).toBe(1);
    expect((await db.user.findUniqueOrThrow({ where: { id: adminId } })).lastLoginAt).not.toBeNull();

    await db.user.update({ where: { id: adminId }, data: { twoFactorEnabled: true } });
    await db.twoFactor.create({ data: { id: "tf-a", userId: adminId, secret: "x", backupCodes: "y" } });
    const mfa = await auth.api.signInEmail({ body: { email: "admin@test.local", password: PW }, asResponse: true });
    expect(await mfa.json()).toMatchObject({ twoFactorRedirect: true });
    expect(await db.session.count({ where: { userId: adminId } })).toBe(1);

    const u = await createUser(admin(), { name: "Lars Lager", email: "lars@test.local", password: "Start-Passwort-1", roleIds: [roles.LAGER] });
    await updateUser(admin(), u.id, { isActive: false });
    const locked = await auth.api.signInEmail({ body: { email: "lars@test.local", password: "Start-Passwort-1" }, asResponse: true });
    expect(locked.status).not.toBe(200);
    expect(await db.session.count({ where: { userId: u.id } })).toBe(0);
  });
});
