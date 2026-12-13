import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { createHmac } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

export const PASSWORD = "Demo-Passwort-2026!";

/** TOTP nach RFC 6238 (SHA-1, 6 Stellen, 30 s) – wie Better Auth */
export function totp(key: Buffer, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** Base32 (RFC 4648) – Schlüssel aus dem QR-Code bzw. der Handeingabe */
export function base32Decode(s: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of s.replace(/=+$/, "").toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

/** Schlüssel der Demo-Benutzer mit MFA-Pflicht (von tests/support/enroll-e2e-mfa.ts angelegt) */
function mfaSecret(email: string): string | undefined {
  const file = "tests/e2e/.auth/mfa.json";
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, string>)[email] : undefined;
}

export async function login(page: Page, email = "admin@demo.mueller-one.local", password = PASSWORD) {
  await page.goto("/login");
  await page.getByLabel("E-Mail-Adresse").fill(email);
  await page.getByLabel("Passwort").fill(password);
  await page.getByRole("button", { name: "Anmelden" }).click();
  const secret = mfaSecret(email);
  if (secret) {
    await page.getByLabel("Code aus der Authenticator-App").fill(totp(Buffer.from(secret, "utf8")));
    await page.getByRole("button", { name: "Bestätigen" }).click();
  }
  await expect(page).toHaveURL(/control-center/);
}

/** Prüft die Seite auf schwerwiegende Barrierefreiheitsprobleme (WCAG 2.1 A/AA). */
export async function expectNoSeriousA11yViolations(page: Page) {
  // Während router.refresh() fehlt der Titel kurz; erst prüfen, wenn die Seite wieder einen hat
  await expect(page).toHaveTitle(/\S/);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target.join(" ")} ${n.html.slice(0, 120)}`).slice(0, 3).join(", ")}`)).toEqual([]);
}
