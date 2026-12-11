import { expect, test } from "@playwright/test";
import { base32Decode, expectNoSeriousA11yViolations, login, totp } from "./helpers";

/**
 * Benutzerverwaltung und Zwei-Faktor: Die Administration legt eine Marktleitung an; diese meldet
 * sich mit dem Startpasswort an, muss ein eigenes Passwort vergeben und die Authenticator-App
 * einrichten, bevor sie die Anwendung nutzen kann. Danach verlangt die Anmeldung den Code.
 */
test("Benutzer anlegen, Startpasswort ändern, Zwei-Faktor einrichten", async ({ page, browser }) => {
  const email = `ml-${Date.now()}@demo.mueller-one.local`;
  const start = "Start-Passwort-2026";
  const own = "Eigenes-Passwort-2026!";

  await login(page);
  await page.goto("/administration");
  await expect(page.getByRole("heading", { name: "Benutzer", exact: true }).first()).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  await page.getByRole("button", { name: "Benutzer anlegen" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill("Max Marktleitung");
  await dialog.getByLabel("E-Mail-Adresse (Anmeldename)").fill(email);
  await dialog.getByLabel("Startpasswort").fill(start);
  await dialog.getByLabel(/Marktleitung/).check();
  await dialog.getByRole("button", { name: "Anlegen" }).click();
  await expect(page).toHaveURL(/administration\/users\//);
  await expect(page.getByText("Benutzer angelegt.")).toBeVisible();
  await expect(page.getByText("Zwei-Faktor Pflicht, noch nicht eingerichtet")).toBeVisible();
  const userUrl = page.url();

  // Neuer Benutzer in eigenem Browserkontext
  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await p2.goto("/login");
  await p2.getByLabel("E-Mail-Adresse").fill(email);
  await p2.getByLabel("Passwort").fill(start);
  await p2.getByRole("button", { name: "Anmelden" }).click();
  await p2.waitForURL(/control-center|account/);
  await p2.goto("/products");
  await expect(p2).toHaveURL(/\/account$/);
  await p2.getByLabel("Startpasswort").fill(start);
  await p2.getByLabel("Neues Passwort", { exact: true }).fill(own);
  await p2.getByLabel("Neues Passwort wiederholen").fill(own);
  await p2.getByRole("button", { name: "Passwort ändern" }).click();

  // Danach Pflicht: Zwei-Faktor einrichten
  await p2.getByLabel("Passwort zur Bestätigung").fill(own);
  await p2.getByRole("button", { name: "Einrichtung starten" }).click();
  await expect(p2.getByRole("img", { name: "QR-Code für die Authenticator-App" })).toBeVisible();
  const secret = base32Decode((await p2.getByTestId("totp-secret").textContent())!.trim());
  await p2.getByLabel("Code aus der App").fill(totp(secret));
  await p2.getByRole("button", { name: "Bestätigen und aktivieren" }).click();
  await expect(p2.getByText("Die Zwei-Faktor-Anmeldung ist eingerichtet.")).toBeVisible();
  await expect(p2.getByRole("list", { name: "Backup-Codes" }).getByRole("listitem")).toHaveCount(10);
  await expectNoSeriousA11yViolations(p2);
  await p2.goto("/products");
  await expect(p2).toHaveURL(/\/products/);
  await ctx2.close();

  // Erneute Anmeldung verlangt den Code
  const ctx3 = await browser.newContext();
  const p3 = await ctx3.newPage();
  await p3.goto("/login");
  await p3.getByLabel("E-Mail-Adresse").fill(email);
  await p3.getByLabel("Passwort").fill(own);
  await p3.getByRole("button", { name: "Anmelden" }).click();
  await p3.getByLabel("Code aus der Authenticator-App").fill("000000" === totp(secret) ? "111111" : "000000");
  await p3.getByRole("button", { name: "Bestätigen" }).click();
  await expect(p3.getByText("Der Code ist nicht korrekt")).toBeVisible();
  await p3.getByLabel("Code aus der Authenticator-App").fill(totp(secret));
  await p3.getByRole("button", { name: "Bestätigen" }).click();
  await expect(p3).toHaveURL(/control-center/);

  // Administration sperrt den Benutzer: Sitzung endet sofort
  await page.goto(userUrl);
  await page.getByRole("button", { name: "Sperren" }).click();
  await expect(page.getByText("Gesperrt. Alle Sitzungen wurden beendet.")).toBeVisible();
  await p3.goto("/products");
  await expect(p3).toHaveURL(/login/);
  await ctx3.close();
});

test("Ohne Benutzerverwaltung keine Änderungen", async ({ page }) => {
  await login(page, "verkauf@demo.mueller-one.local");
  await page.goto("/administration");
  await expect(page.getByText("Keine Berechtigung")).toBeVisible();
  await page.goto("/account");
  await expect(page.getByRole("heading", { name: "Zwei-Faktor-Anmeldung" })).toBeVisible();
});
