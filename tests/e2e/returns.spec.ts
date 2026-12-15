import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations, login } from "./helpers";

/**
 * Phase 5: Retouren. Die Demodaten enthalten eine gebuchte Kundenretoure (defekter Akkuschrauber)
 * und eine versendete Lieferantenretoure mit offener Gutschrift.
 */
test.describe.serial("Retouren", () => {
  test("Verkauf nimmt Ware von Laufkundschaft zurück und bucht sie ein", async ({ page }) => {
    await login(page, "verkauf@demo.mueller-one.local");
    await page.goto("/returns");
    await expect(page.getByRole("heading", { level: 1, name: "Retouren" })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "Laufkundschaft (Demo)" })).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.getByRole("button", { name: "Neue Kundenretoure" }).click();

    await page.getByLabel("Name (Laufkundschaft, optional)").fill("Herr Testkunde");
    await page.getByRole("button", { name: "Retoure anlegen" }).click();
    await expect(page).toHaveURL(/\/returns\/customer\/[0-9a-f-]{36}/);

    const search = page.getByLabel("Artikel suchen oder Barcode scannen");
    await search.fill("100011");
    await search.press("Enter");
    await page.getByLabel("Menge", { exact: true }).fill("1");
    await page.getByLabel("Zustand der Ware").selectOption("RESALEABLE");
    await page.getByRole("button", { name: "Position hinzufügen" }).click();
    await expect(page.getByRole("row").filter({ hasText: "100011" })).toBeVisible();
    await expectNoSeriousA11yViolations(page);

    await page.getByRole("button", { name: "Retoure buchen" }).click();
    await page.getByRole("button", { name: "Jetzt buchen" }).click();
    await expect(page.getByText(/Gebucht am/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Retourenbeleg" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Position hinzufügen" })).toHaveCount(0);
  });

  test("Einkauf erfasst die Gutschrift zur versendeten Rücksendung", async ({ page }) => {
    await login(page, "einkauf@demo.mueller-one.local");
    await page.goto("/returns/supplier");
    await expect(page.getByText("Offene Gutschriften (netto)")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.getByRole("row").filter({ hasText: "Versendet, Gutschrift offen" }).getByRole("link").first().click();
    await expect(page.getByRole("heading", { level: 1, name: /Rücksendung LR-/ })).toBeVisible();
    await page.getByRole("button", { name: "Gutschrift erfassen" }).click();
    await page.getByLabel("Gutschriftsnummer").fill("GS-E2E-1");
    await page.getByRole("button", { name: "Gutschrift speichern" }).click();
    await expect(page.getByText(/Gutschrift GS-E2E-1 über/)).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("Stammdatenpflege sieht keine Retouren", async ({ page }) => {
    await login(page, "stammdaten@demo.mueller-one.local");
    await page.goto("/returns");
    await expect(page.getByText("Keine Berechtigung", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: /Retouren/ })).toHaveCount(0);
  });
});
