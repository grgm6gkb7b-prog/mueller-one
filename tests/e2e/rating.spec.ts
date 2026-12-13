import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations, login } from "./helpers";

/**
 * Lieferantenbewertung. Die Demodaten enthalten rückdatierte Lieferungen: Elektro pünktlich und genau,
 * Baustoffe einmal zu spät und einmal zu wenig, Garten zweimal zu spät und mit beschädigter Ware.
 */
test.describe("Lieferantenbewertung", () => {
  test("Einkauf sieht die Rangliste und verfolgt eine Auffälligkeit bis zum Beleg", async ({ page }) => {
    await login(page, "einkauf@demo.mueller-one.local");
    await page.goto("/purchasing/ratings");
    await expect(page.getByRole("heading", { level: 1, name: "Lieferantenbewertung" })).toBeVisible();
    const first = page.getByRole("row").filter({ hasText: "Elektro-Vertrieb West" });
    await expect(first.getByRole("cell").first()).toHaveText("1");
    await expect(first).toContainText("A – zuverlässig");
    await expect(first).toContainText("100,0");
    await expect(page.getByRole("row").filter({ hasText: "Baustoffhandel Mitte" })).toContainText("B – mit Auffälligkeiten");
    await expect(page.getByText("So wird bewertet")).toBeVisible();
    await expectNoSeriousA11yViolations(page);

    await page.getByRole("link", { name: /Gartenbedarf Ost/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: /L1004 Gartenbedarf Ost/ })).toBeVisible();
    await expect(page.getByText("C – kritisch").first()).toBeVisible();
    const late = page.getByRole("row").filter({ hasText: "5 Tage verspätet" });
    await expect(late).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "2 beschädigt erhalten" })).toBeVisible();
    await expect(page.getByText("Verlauf", { exact: true })).toBeVisible();
    await expectNoSeriousA11yViolations(page);

    await late.getByRole("link").click();
    await expect(page).toHaveURL(/\/purchasing\/[0-9a-f-]{36}$/);
  });

  test("Bewertungskarte am Lieferanten", async ({ page }) => {
    await login(page, "einkauf@demo.mueller-one.local");
    await page.goto("/suppliers");
    await page.getByRole("link", { name: /Baustoffhandel Mitte/ }).click();
    const card = page.locator("div").filter({ has: page.getByText("Bewertung", { exact: true }) }).filter({ hasText: "Termintreue" }).last();
    await expect(card).toContainText("B – mit Auffälligkeiten");
    await expect(card).toContainText(/Termintreue\s*66,7 %/);
    await card.getByRole("link", { name: "Details und Verlauf" }).click();
    await expect(page.getByRole("heading", { level: 1, name: /L1005 Baustoffhandel Mitte/ })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "Unterlieferung" })).toBeVisible();
  });
});
