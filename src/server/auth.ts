import "server-only";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins";
import { db } from "./db";

/**
 * Authentifizierung mit Better Auth (E-Mail + Passwort, Datenbanksitzungen).
 *
 * - Öffentliche Registrierung ist deaktiviert: Benutzer legt die Administration an (Benutzerverwaltung).
 * - Passwörter werden mit scrypt gehasht (Better-Auth-Standard).
 * - Rate Limiting für Anmeldeversuche ist aktiv.
 * - Zwei-Faktor-Anmeldung (TOTP, Plugin `twoFactor`): Pflicht für Rollen mit `requires_mfa`,
 *   erzwungen in authz/context.ts (siehe docs/21-benutzerverwaltung.md).
 */
export const auth = betterAuth({
  appName: "MÜLLER ONE",
  database: prismaAdapter(db, { provider: "postgresql" }),
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL,
  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
    minPasswordLength: 12,
    maxPasswordLength: 128,
  },
  session: {
    expiresIn: 60 * 60 * 12, // 12 Stunden (eine Schicht)
    updateAge: 60 * 60, // Verlängerung höchstens stündlich
  },
  user: {
    additionalFields: {
      organizationId: { type: "string", required: true, input: false },
      isActive: { type: "boolean", required: false, defaultValue: true, input: false },
      mustChangePassword: { type: "boolean", required: false, defaultValue: false, input: false },
    },
  },
  databaseHooks: {
    session: {
      create: {
        // Gesperrte Konten erhalten keine Sitzung (zusätzlich zur Prüfung bei jeder Anfrage).
        before: async (session) => {
          const user = await db.user.findUnique({ where: { id: session.userId }, select: { isActive: true } });
          return user?.isActive ? undefined : false;
        },
        // Letzte Anmeldung für die Benutzerverwaltung (erst nach bestandenem zweiten Faktor)
        after: async (session) => {
          await db.user.update({ where: { id: session.userId }, data: { lastLoginAt: new Date() } }).catch(() => undefined);
        },
      },
    },
  },
  rateLimit: {
    enabled: process.env.NODE_ENV !== "test",
    window: 60,
    max: 100,
    customRules: {
      // Standard 10 Versuche je Minute und IP; nur für E2E-Tests per Umgebungsvariable anhebbar.
      "/sign-in/email": { window: 60, max: Number(process.env.AUTH_SIGNIN_RATE_LIMIT) || 10 },
      // Zweiter Faktor: wie die Anmeldung je IP begrenzt (zusätzlich höchstens 5 Fehlversuche je Anmeldung)
      "/two-factor/verify-totp": { window: 60, max: Number(process.env.AUTH_SIGNIN_RATE_LIMIT) || 10 },
      "/two-factor/verify-backup-code": { window: 60, max: Number(process.env.AUTH_SIGNIN_RATE_LIMIT) || 10 },
    },
  },
  advanced: {
    useSecureCookies: process.env.NODE_ENV === "production",
  },
  telemetry: { enabled: false },
  plugins: [
    twoFactor({
      issuer: "MÜLLER ONE",
      // „Gerät vertrauen“ wird in der Oberfläche nicht angeboten: jede Anmeldung verlangt den Code.
      backupCodeOptions: { amount: 10, length: 10 },
    }),
    nextCookies(),
  ],
});

export type AuthSession = typeof auth.$Infer.Session;
