import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations, login } from "./helpers";

/**
 * Rechnungsprüfung. Die Demodaten enthalten eine vollständig gelieferte Sanitärbestellung und eine
 * Rechnung über die Brausegarnituren, deren Preis über dem Bestellpreis liegt (wartet auf Freigabe).
 */
test.describe.serial("Rechnungsprüfung", () => {
  test("Marktleitung prüft die Abweichung und gibt die Rechnung mit Begründung frei", async ({ page }) => {
    await login(page, "marktleitung@demo.mueller-one.local");
    await page.goto("/purchasing/invoices?status=PENDING_APPROVAL");
    await expect(page.getByRole("heading", { level: 1, name: "Rechnungsprüfung" })).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.getByRole("link", { name: /RE-\d{4}-00001/ }).click();
    await expect(page.getByText("Abweichung, wartet auf Freigabe", { exact: true })).toBeVisible();
    await expect(page.getByText(/Preis 25,90\s€ statt 24,50\s€ laut Bestellung/).first()).toBeVisible();
    await expect(page.getByText(/Geliefert, aber nicht auf dieser Rechnung/)).toHaveCount(0);
    await expectNoSeriousA11yViolations(page);

    await page.getByRole("button", { name: "Abweichung freigeben" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Abweichung freigeben" }).click();
    await expect(dialog.getByText(/Bitte begründen/)).toBeVisible();
    await dialog.getByLabel("Begründung").fill("Preiserhöhung vom Lieferanten angekündigt");
    await dialog.getByRole("button", { name: "Abweichung freigeben" }).click();
    await expect(page.getByText("Zur Zahlung freigegeben", { exact: true })).toBeVisible();
    await expect(page.getByText("Preiserhöhung vom Lieferanten angekündigt").first()).toBeVisible();
  });

  test("Einkauf erfasst die Restrechnung, gleicht die Summe ab und sie wird automatisch freigegeben", async ({ page }) => {
    await login(page, "einkauf@demo.mueller-one.local");
    await page.goto("/purchasing/invoices");
    await page.getByRole("button", { name: "Rechnung erfassen" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Bestellung").selectOption({ label: (await dialog.getByLabel("Bestellung").locator("option", { hasText: "Sanitär" }).first().textContent())! });
    await dialog.getByLabel("Rechnungsnummer des Lieferanten").fill("E2E-SAN-2");
    await dialog.getByRole("button", { name: "Anlegen" }).click();
    await expect(page).toHaveURL(/\/purchasing\/invoices\/[0-9a-f-]{36}/);
    await expect(page.getByRole("row").filter({ hasText: "200012" })).toContainText("passt");
    await expect(page.getByRole("row").filter({ hasText: "200002" })).toHaveCount(0);
    await expectNoSeriousA11yViolations(page);

    await page.getByRole("button", { name: "Abschließen und abgleichen" }).click();
    await expect(page.getByText(/Rechnungsbetrag brutto laut Beleg angeben/)).toBeVisible();

    // 50 × 1,95 € = 97,50 € netto + 19 % = 116,03 €; Beleg weist 116,05 € aus (Rundung)
    await page.getByRole("button", { name: "Kopfdaten und Betrag" }).click();
    await page.getByRole("dialog").getByLabel("Rechnungsbetrag brutto laut Beleg (€)").fill("116,05");
    await page.getByRole("dialog").getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByTestId("invoice-totals")).toContainText("(Rundung)");
    await page.getByRole("button", { name: "Abschließen und abgleichen" }).click();
    await expect(page.getByText("Zur Zahlung freigegeben", { exact: true })).toBeVisible();
    await expect(page.getByText(/automatisch \(ohne Abweichung\)/)).toBeVisible();

    // Bestellung zeigt beide Rechnungen
    await page.getByRole("link", { name: /BE-\d{4}-\d{5}/ }).first().click();
    await page.getByRole("tab", { name: /Rechnungen/ }).click();
    await expect(page.getByRole("row").filter({ hasText: "E2E-SAN-2" })).toContainText("Zur Zahlung freigegeben");
  });

  test("Lager sieht Rechnungen, kann aber keine erfassen", async ({ page }) => {
    await login(page, "lager@demo.mueller-one.local");
    await page.goto("/purchasing/invoices?status=ALL");
    await expect(page.getByRole("heading", { level: 1, name: "Rechnungsprüfung" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Rechnung erfassen" })).toHaveCount(0);
  });
});
