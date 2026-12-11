import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations, login } from "./helpers";

/**
 * Phase 5: Sortimentsanalyse auf Basis der rückdatierten Demo-Absatzhistorie (zwölf Artikel).
 */
test.describe.serial("Sortimentsanalyse", () => {
  test("Stammdatenpflege sieht die Analyse, kann aber nichts übernehmen", async ({ page }) => {
    await login(page, "stammdaten@demo.mueller-one.local");
    await page.goto("/assortment");
    await expect(page.getByRole("heading", { level: 1, name: "Sortimentsanalyse" })).toBeVisible();
    await expect(page.getByRole("table", { name: "ABC/XYZ-Matrix" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Klassen übernehmen/ })).toHaveCount(0);
    await expectNoSeriousA11yViolations(page);
  });

  test("Einkauf filtert die Matrix, prüft Langsamdreher und übernimmt die Klassen", async ({ page }) => {
    await login(page, "einkauf@demo.mueller-one.local");
    await page.goto("/assortment");
    await page.getByRole("link", { name: /^AX/ }).click();
    await expect(page.getByRole("row").filter({ hasText: "Zement CEM II" })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "Blumenerde" })).toHaveCount(0);
    await expectNoSeriousA11yViolations(page);

    await page.getByRole("link", { name: "Langsamdreher", exact: true }).first().click();
    await expect(page.getByRole("heading", { name: "Langsamdreher nach gebundenem Kapital" })).toBeVisible();
    await expectNoSeriousA11yViolations(page);

    await page.goto("/assortment");
    await page.getByRole("button", { name: /Klassen übernehmen/ }).click();
    await page.getByRole("button", { name: "Jetzt übernehmen" }).click();
    await expect(page.getByText(/Artikel aktualisiert/)).toBeVisible();
    await expect(page.getByText(/Zuletzt übernommen am/)).toBeVisible();
    await expect(page.getByRole("button", { name: "0 Klassen übernehmen" })).toBeDisabled();

    await page.getByRole("link", { name: /Zement CEM II/ }).click();
    await expect(page.getByText("A / X")).toBeVisible();
  });

  test("Vorgaben sind barrierefrei und geprüft", async ({ page }) => {
    await login(page, "einkauf@demo.mueller-one.local");
    await page.goto("/assortment/settings");
    await expectNoSeriousA11yViolations(page);
    await page.getByLabel("A-Artikel bis kumuliert (% Umsatz)").fill("99");
    await page.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Die A-Grenze muss größer als 0 und kleiner als die B-Grenze sein.")).toBeVisible();
  });
});
