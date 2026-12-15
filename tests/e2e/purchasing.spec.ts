import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations, login } from "./helpers";

/**
 * Phase 4: Lieferanten, Bestellvorschlag, Bestellung mit Freigabe und Wareneingang gegen die Bestellung.
 * Grundlage sind die Demobestellungen aus dem Seed (BE-…-00001 in Lieferung, BE-…-00002 wartet auf Freigabe).
 */
test.describe.serial("Einkauf und Bestellwesen", () => {
  test("Einkauf sieht Bestellvorschlag und Lieferanten", async ({ page }) => {
    await login(page, "einkauf@demo.mueller-one.local");
    await page.goto("/purchasing/suggestions");
    await expect(page.getByRole("heading", { level: 1, name: "Bestellvorschlag" })).toBeVisible();
    await expect(page.getByText(/bereits in BE-/).first()).toBeVisible();
    await expectNoSeriousA11yViolations(page);

    await page.goto("/suppliers");
    await expect(page.getByRole("heading", { level: 1, name: "Lieferanten" })).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.getByRole("link", { name: /L1005/ }).click();
    await expect(page.getByText("30 Tage netto, 10 Tage 3 % Skonto")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("Einkauf legt eine Bestellung an und gibt sie unter der Wertgrenze selbst frei", async ({ page }) => {
    await login(page, "einkauf@demo.mueller-one.local");
    await page.goto("/purchasing");
    await expect(page.getByRole("heading", { level: 1, name: "Einkauf und Bestellungen" })).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.getByRole("button", { name: "Neue Bestellung" }).click();
    await page.getByLabel("Lieferant").selectOption({ label: "L1002 · Sanitär-Großhandel Süd (Demo)" });
    await page.getByRole("button", { name: "Bestellung anlegen" }).click();
    await expect(page).toHaveURL(/\/purchasing\/[0-9a-f-]{36}/);

    const search = page.getByLabel("Artikel suchen oder Barcode scannen");
    await search.fill("200001");
    await search.press("Enter");
    await page.getByLabel("Menge (Einkaufseinheit)").fill("3");
    await page.getByRole("button", { name: "Hinzufügen" }).click();
    await expect(page.getByRole("row").filter({ hasText: "Einhebel-Waschtischarmatur" })).toBeVisible();
    await expectNoSeriousA11yViolations(page);

    await page.getByRole("button", { name: "Bestellung freigeben" }).click();
    await expect(page.getByText("Freigegeben, nicht übermittelt", { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "Als übermittelt kennzeichnen" }).click();
    await expect(page.getByText("Bestellt", { exact: true }).first()).toBeVisible();
  });

  test("Marktleitung gibt die Bestellung über der Wertgrenze frei", async ({ page }) => {
    await login(page, "marktleitung@demo.mueller-one.local");
    await page.goto("/purchasing?status=PENDING_APPROVAL");
    await page.getByRole("link", { name: /BE-\d{4}-00002/ }).click();
    await expect(page.getByText("Wartet auf Freigabe", { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "Freigeben" }).click();
    await expect(page.getByText("Freigegeben, nicht übermittelt", { exact: true }).first()).toBeVisible();
  });

  test("Lager bucht einen Teil der Lieferung gegen die Bestellung", async ({ page }) => {
    await login(page, "lager@demo.mueller-one.local");
    await page.goto("/purchasing?status=IN_DELIVERY");
    await page.getByRole("link", { name: /BE-\d{4}-00001/ }).click();
    await page.getByRole("link", { name: "Wareneingang erfassen" }).click();
    await expect(page.getByLabel("Bestellung")).not.toHaveValue("");
    await page.getByLabel("Lieferscheinnummer").fill("E2E-LS-PO-1");
    await page.getByRole("button", { name: "Wareneingang anlegen" }).click();
    await expect(page).toHaveURL(/\/goods-receipts\/[0-9a-f-]{36}/);
    await expect(page.getByRole("columnheader", { name: "Bestellt (offen)" })).toBeVisible();

    const firstArticle = (await page.locator("tbody tr").first().locator(".font-mono").first().textContent())!.trim();
    const code = page.getByLabel("Barcode oder Artikelnummer");
    await code.fill(firstArticle);
    await code.press("Enter");
    await expect(page.getByText("1 Scan(s)")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.getByRole("button", { name: "Wareneingang buchen" }).click();
    await expect(page.getByText(/^Gebucht am/)).toBeVisible();

    await page.getByRole("link", { name: /BE-\d{4}-00001/ }).first().click();
    await expect(page.getByText("Teilweise geliefert", { exact: true }).first()).toBeVisible();
  });
});
