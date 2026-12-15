import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations, login } from "./helpers";

/**
 * Einkaufskonditionen. Die Demodaten enthalten beim Baustoffhandel eine Zementstaffel, einen
 * Aktionspreis für Fliesenkleber im laufenden Monat und eine zweistufige Jahresbonusstaffel.
 */
test.describe.serial("Einkaufskonditionen", () => {
  test("Einkauf sieht Staffeln und Bonusstand, legt einen Staffelpreis an und beendet ihn", async ({ page }) => {
    await login(page, "einkauf@demo.mueller-one.local");
    await page.goto("/suppliers");
    await page.getByRole("link", { name: /Baustoffhandel Mitte/ }).click();
    await page.getByRole("tab", { name: "Konditionen" }).click();
    const tiers = page.getByRole("region", { name: "Staffel- und Aktionspreise" });
    await expect(tiers.getByRole("row").filter({ hasText: "500001" }).filter({ hasText: "200 SACK" })).toContainText(/4,05\s€/);
    await expect(tiers.getByRole("row").filter({ hasText: "500002" })).toContainText("gültig");
    await expect(page.getByText(/Bonuszeitraum 01\.01\.\d{4}–31\.12\.\d{4}/)).toBeVisible();
    await expect(page.getByRole("meter", { name: "Fortschritt zur nächsten Bonusstufe" })).toBeVisible();
    await expectNoSeriousA11yViolations(page);

    await page.getByRole("button", { name: "Staffelpreis", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Artikel").selectOption({ label: (await dialog.getByLabel("Artikel").locator("option", { hasText: "OSB-Platte" }).textContent())! });
    await dialog.getByLabel(/Ab Menge/).fill("50");
    await dialog.getByRole("button", { name: "Staffelpreis anlegen" }).click();
    await expect(dialog.getByText(/Bitte einen Preis ≥ 0/)).toBeVisible();
    await dialog.getByLabel(/Netto-EK je Einheit/).fill("19,90");
    await dialog.getByRole("button", { name: "Staffelpreis anlegen" }).click();
    await expect(dialog).toBeHidden();
    const osb = tiers.getByRole("row").filter({ hasText: "500010" });
    await expect(osb).toContainText(/19,90\s€/);
    await expect(osb).toContainText("50 STK");

    await osb.getByRole("button", { name: /beenden/ }).click();
    const end = page.getByRole("dialog");
    await end.getByLabel("Grund").fill("Testlauf");
    await end.getByRole("button", { name: "Beenden" }).click();
    await expect(end).toBeHidden();
    await expect(osb).toContainText("beendet");
    await expect(osb).toContainText("Testlauf");
    await expect(osb.getByRole("button", { name: /beenden/ })).toHaveCount(0);
  });

});
