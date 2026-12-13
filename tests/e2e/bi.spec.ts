import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations, login } from "./helpers";

/**
 * Phase 6: Kennzahlen und BI. Die Demodaten enthalten vier Kassentage der letzten Wochen,
 * daher zeigen Umsatz und Bons in den letzten 30 Tagen Werte.
 */
test.describe("Kennzahlen", () => {
  test("Marktleitung sieht Kennzahlen mit Formel und klappt den Umsatz bis zum Bon auf", async ({ page }) => {
    await login(page, "marktleitung@demo.mueller-one.local");
    await page.goto("/bi");
    await expect(page.getByRole("heading", { level: 1, name: "Kennzahlen" })).toBeVisible();
    await expect(page.getByTestId("kpi-sales-gross")).not.toContainText("0,00 €");
    await expect(page.getByTestId("kpi-receipts")).toBeVisible();
    await expect(page.getByTestId("kpi-stock-value")).toBeVisible();
    await expect(page.getByRole("heading", { name: "KPI-Katalog" })).toBeVisible();
    await expectNoSeriousA11yViolations(page);

    await page.getByTestId("kpi-sales-gross").click();
    await expect(page).toHaveURL(/\/bi\/sales-gross/);
    await expect(page.getByRole("heading", { level: 1, name: "Umsatz brutto" })).toBeVisible();
    await expect(page.getByText(/Summe Bruttobetrag aller Artikelpositionen/)).toBeVisible();
    await expect(page.getByTestId("kpi-value")).not.toHaveText("0,00 €");
    await expectNoSeriousA11yViolations(page);
    const receipt = page.getByRole("link", { name: /^K1-\d{6}$/ }).first();
    await expect(receipt).toBeVisible();
    await receipt.click();
    await expect(page).toHaveURL(/\/pos\/receipts\//);
  });

  test("Filter nach Warengruppe ändert die Werte", async ({ page }) => {
    await login(page, "einkauf@demo.mueller-one.local");
    await page.goto("/bi");
    const total = await page.getByTestId("kpi-sales-gross").textContent();
    await page.getByRole("combobox", { name: "Warengruppe" }).selectOption({ label: "10 Werkzeuge" });
    await expect(page).toHaveURL(/categoryId=/);
    await expect(page.getByTestId("kpi-sales-gross")).not.toHaveText(total!);
  });

  test("Lager sieht keine Kennzahlen", async ({ page }) => {
    await login(page, "lager@demo.mueller-one.local");
    await page.goto("/bi");
    await expect(page.getByText("Keine Berechtigung", { exact: true })).toBeVisible();
  });
});
