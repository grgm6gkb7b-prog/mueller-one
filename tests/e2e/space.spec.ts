import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations, login } from "./helpers";

/**
 * Phase 5: Flächenmanagement mit dem Demo-Marktplan (sieben Regale, Facings teils zu knapp bzw. zu großzügig).
 */
test.describe.serial("Flächenmanagement", () => {
  test("Verkauf sieht Marktplan und Hinweise, kann aber nichts planen", async ({ page }) => {
    await login(page, "verkauf@demo.mueller-one.local");
    await page.goto("/space");
    await expect(page.getByRole("heading", { level: 1, name: "Flächen und Regale" })).toBeVisible();
    await expect(page.getByRole("group", { name: /Marktplan mit 7 Regalen/ })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "Mantelleitung" }).filter({ hasText: "Zu wenige Facings" })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "OSB-Platte" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Regal anlegen" })).toHaveCount(0);
    await expectNoSeriousA11yViolations(page);
  });

  test("Marktleitung erhöht die Facings und legt ein Regal an", async ({ page }) => {
    await login(page, "marktleitung@demo.mueller-one.local");
    await page.goto("/space");
    await page.getByRole("link", { name: "R-04 Elektroinstallation und Licht", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: /Regal R-04/ })).toBeVisible();
    await expect(page.getByRole("region", { name: "Boden 1" }).getByText(/Zu wenige Facings/)).toBeVisible();
    await expectNoSeriousA11yViolations(page);

    await page.getByRole("button", { name: /Platzierung 300010 bearbeiten/ }).click();
    await page.getByRole("dialog").getByLabel("Facings").fill("3");
    await page.getByRole("dialog").getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByRole("region", { name: "Boden 1" }).getByText(/3 F\. × 6 = 18/)).toBeVisible();
    await expect(page.getByRole("region", { name: "Boden 1" }).getByText(/Zu wenige Facings/)).toHaveCount(0);

    await page.goto("/space");
    await page.getByRole("button", { name: "Regal anlegen" }).click();
    await page.getByLabel("Regalnummer").fill("R-09");
    await page.getByLabel("Bezeichnung").fill("Holz und Platten");
    await page.getByLabel("Lage links (x, cm)").fill("2200");
    await page.getByLabel("Lage oben (y, cm)").fill("600");
    await page.getByRole("dialog").getByRole("button", { name: "Regal anlegen" }).click();
    await expect(page.getByRole("heading", { level: 1, name: /Regal R-09/ })).toBeVisible();
    const search = page.getByLabel("Artikel suchen oder Barcode scannen");
    await search.fill("500010");
    await search.press("Enter");
    await page.getByRole("button", { name: "Platzieren" }).click();
    await expect(page.getByRole("region", { name: "Boden 1" }).getByText("OSB-Platte", { exact: false })).toBeVisible();
    await page.goto("/space");
    await expect(page.getByText(/ohne Regalplatz \(1\)/)).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "OSB-Platte" }).filter({ hasText: "Zu wenige Facings" })).toBeVisible();
  });
});
