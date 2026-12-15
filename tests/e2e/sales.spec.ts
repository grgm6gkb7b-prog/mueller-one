import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations, login } from "./helpers";

/**
 * Phase 5: Kunden, Angebot und Kundenauftrag mit Reservierung und Ausgabe.
 * Grundlage sind die Demo-Kundenaufträge aus dem Seed (KA-…-00001 abholbereit, KA-…-00002 Angebot).
 */
test.describe.serial("Kundenaufträge", () => {
  test("Verkauf sieht Aufträge, Angebot und Kundenstamm", async ({ page }) => {
    await login(page, "verkauf@demo.mueller-one.local");
    await page.goto("/orders");
    await expect(page.getByRole("heading", { level: 1, name: "Angebote und Kundenaufträge" })).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/orders?status=QUOTE");
    await page.getByRole("link", { name: /KA-\d{4}-00002/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: /Angebot KA-\d{4}-00002/ })).toBeVisible();
    await expect(page.getByRole("link", { name: "Angebot", exact: true })).toBeVisible();
    await expectNoSeriousA11yViolations(page);

    await page.goto("/customers");
    await expect(page.getByRole("heading", { level: 1, name: "Kunden" })).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.getByRole("link", { name: /Dachdeckerei Beispiel/ }).click();
    await expect(page.getByText("DE000000000")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("Verkauf legt einen Auftrag an, bestätigt ihn und die Ware wird reserviert", async ({ page }) => {
    await login(page, "verkauf@demo.mueller-one.local");
    await page.goto("/orders");
    await page.getByRole("button", { name: "Neuer Auftrag / Angebot" }).click();
    const customer = page.getByLabel("Kunde suchen");
    await customer.fill("Erika");
    await customer.press("Enter");
    await expect(page.getByText(/Erika Beispiel \(Demo\)/)).toBeVisible();
    await page.getByRole("button", { name: "Auftrag anlegen" }).click();
    await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}/);

    const search = page.getByLabel("Artikel suchen oder Barcode scannen");
    await search.fill("500001");
    await search.press("Enter");
    await page.getByLabel("Menge").fill("2");
    await page.getByRole("button", { name: "Hinzufügen" }).click();
    await expect(page.getByRole("row").filter({ hasText: "Zement CEM II" })).toBeVisible();
    await expectNoSeriousA11yViolations(page);

    await page.getByRole("button", { name: "Auftrag bestätigen und reservieren" }).click();
    await expect(page.getByText("Abhol- bzw. lieferbereit", { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/reserviert an/)).toBeVisible();
  });

  test("Lager gibt die Ware an den Kunden aus", async ({ page }) => {
    await login(page, "lager@demo.mueller-one.local");
    await page.goto("/orders?status=READY");
    await page.getByRole("row").filter({ hasText: "Erika Beispiel" }).getByRole("link").first().click();
    await page.getByRole("button", { name: "Ware ausgeben" }).click();
    await expect(page.getByLabel(/Menge Zement CEM II.* ausgeben/)).toHaveValue("2");
    await expectNoSeriousA11yViolations(page);
    await page.getByRole("button", { name: "Ausgabe buchen" }).click();
    await expect(page.getByText("Vollständig ausgegeben", { exact: true }).first()).toBeVisible();
    await page.getByRole("tab", { name: /Ausgaben/ }).click();
    await expect(page.getByRole("heading", { name: "Ausgaben an den Kunden" })).toBeVisible();
  });
});
