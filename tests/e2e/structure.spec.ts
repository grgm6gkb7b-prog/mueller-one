import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations, login } from "./helpers";

/**
 * Märkte und Lagerplätze pflegen: Anschrift ändern, Lagerplätze in Serie mit Vorschau anlegen,
 * Deaktivierung eines Lagers mit Bestand wird mit Begründung abgelehnt.
 */
test.describe.serial("Lagerstruktur", () => {
  test("Admin ändert die Marktanschrift und legt Lagerplätze in Serie an", async ({ page }) => {
    await login(page);
    await page.goto("/inventory/settings");
    await expect(page.getByText("Musterstraße 1")).toBeVisible();
    await expectNoSeriousA11yViolations(page);

    await page.getByRole("button", { name: "Markt M01 bearbeiten" }).click();
    const store = page.getByRole("dialog");
    await store.getByLabel("Straße und Hausnummer").fill("Industriestraße 7");
    await store.getByLabel("PLZ").fill("54321");
    await store.getByRole("button", { name: "Speichern" }).click();
    await expect(store).toBeHidden();
    await expect(page.getByText(/Industriestraße 7/)).toBeVisible();

    await page.getByRole("button", { name: "Lagerplätze in Serie" }).first().click();
    const series = page.getByRole("dialog");
    await series.getByLabel("Gang von").fill("D");
    await series.getByLabel("Gang bis").fill("E");
    await series.getByLabel("Regal bis").fill("2");
    await series.getByLabel(/Fach bis/).fill("3");
    await series.getByLabel(/Zone/).fill("Garten");
    await series.getByRole("button", { name: "Vorschau" }).click();
    await expect(series.getByText(/12 Lagerplätze von D-01-01 bis E-02-03/)).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await series.getByRole("button", { name: "12 Lagerplätze anlegen" }).click();
    await expect(series.getByText("12 Lagerplätze angelegt.")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("cell", { name: "E-02-03", exact: true })).toBeVisible();
  });

  test("Lager mit Bestand lässt sich nicht deaktivieren", async ({ page }) => {
    await login(page);
    await page.goto("/inventory/settings");
    await page.getByRole("button", { name: "Lager M01 · AL bearbeiten" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Lager aktiv").uncheck();
    await dialog.getByRole("button", { name: "Speichern" }).click();
    await expect(dialog.getByText(/Das Lager kann nicht deaktiviert werden/)).toBeVisible();
    await expect(dialog.getByText(/Bestand/)).toBeVisible();
  });
});
