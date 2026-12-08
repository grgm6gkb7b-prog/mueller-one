import "server-only";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { db } from "./db";

/**
 * Authentifizierung mit Better Auth (E-Mail + Passwort, Datenbanksitzungen).
 *
 * - Öffentliche Registrierung ist deaktiviert: Benutzer werden durch die Administration angelegt
 *   (derzeit per Seed / Skript, Benutzerverwaltung im UI folgt).
 * - Passwörter werden mit scrypt gehasht (Better-Auth-Standard).
 * - Rate Limiting für Anmeldeversuche ist aktiv.
 * - MFA (TOTP) für privilegierte Rollen ist geplant, siehe docs/05-berechtigungskonzept.md.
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
    },
  },
  rateLimit: {
    enabled: process.env.NODE_ENV !== "test",
    window: 60,
    max: 100,
    customRules: {
      // Standard 10 Versuche je Minute und IP; nur für E2E-Tests per Umgebungsvariable anhebbar.
      "/sign-in/email": { window: 60, max: Number(process.env.AUTH_SIGNIN_RATE_LIMIT) || 10 },
    },
  },
  advanced: {
    useSecureCookies: process.env.NODE_ENV === "production",
  },
  telemetry: { enabled: false },
  plugins: [nextCookies()],
});

export type AuthSession = typeof auth.$Infer.Session;
