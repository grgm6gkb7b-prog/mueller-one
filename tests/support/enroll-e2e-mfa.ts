/**
 * E2E-Vorbereitung: richtet für die Demo-Benutzer mit MFA-Pflicht (Administration, Marktleitung)
 * eine TOTP-Anmeldung mit zufälligem Schlüssel ein, verschlüsselt wie Better Auth (BETTER_AUTH_SECRET).
 * Die Klartext-Schlüssel landen nur in tests/e2e/.auth/mfa.json (git-ignoriert), damit der
 * Login-Helfer die Codes berechnen kann. Nur gegen eine Testdatenbank.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { symmetricEncrypt } from "better-auth/crypto";
import { db } from "../../src/server/db";

export const MFA_FILE = "tests/e2e/.auth/mfa.json";

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  if (!/test/i.test(new URL(url).pathname)) throw new Error("Sicherheitsabbruch: keine Testdatenbank.");
  const key = process.env.BETTER_AUTH_SECRET;
  if (!key) throw new Error("BETTER_AUTH_SECRET fehlt.");
  const users = await db.user.findMany({ where: { roles: { some: { role: { requiresMfa: true } } } }, select: { id: true, email: true } });
  const secrets: Record<string, string> = {};
  for (const u of users) {
    const secret = randomBytes(24).toString("base64url").slice(0, 32);
    await db.twoFactor.deleteMany({ where: { userId: u.id } });
    await db.twoFactor.create({
      data: {
        id: randomUUID(),
        userId: u.id,
        secret: await symmetricEncrypt({ key, data: secret }),
        backupCodes: await symmetricEncrypt({ key, data: JSON.stringify(["E2E-BACKUP-1", "E2E-BACKUP-2"]) }),
        verified: true,
      },
    });
    await db.user.update({ where: { id: u.id }, data: { twoFactorEnabled: true } });
    secrets[u.email] = secret;
  }
  mkdirSync("tests/e2e/.auth", { recursive: true });
  writeFileSync(MFA_FILE, JSON.stringify(secrets, null, 2));
  console.log(`Zwei-Faktor für ${users.length} Demo-Benutzer eingerichtet (E2E).`);
  await db.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
