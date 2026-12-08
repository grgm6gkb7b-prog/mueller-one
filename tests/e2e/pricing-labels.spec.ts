import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations, login } from "./helpers";

/**
 * Phase 2: Preisänderung mit Vier-Augen-Freigabe und Etikettendruck.
 * Die Tests laufen nacheinander (workers: 1) und bauen aufeinander auf.
 */
test.describe.serial("Pricing und Label Studio", () => {
  test("Einkauf beantragt einen Preis unter Einstand", async ({ page }) => {
    await login(page, "einkauf@demo.mueller-one.local");
    await page.goto("/pricing?q=100003");
    await expect(page.getByRole("heading", { name: "Preise und Kalkulation" })).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.getByRole("link", { name: "Winkelschleifer 125 mm, 900 W" }).click();
    await expect(page.getByRole("heading", { name: /Winkelschleifer/ })).toBeVisible();

    await page.getByLabel(/Verkaufspreis brutto/).fill("29,99");
    await page.getByLabel("Begründung").fill("E2E: Abverkauf unter Einstand");
    await expect(page.getByText("Freigabe durch eine zweite Person erforderlich.")).toBeVisible();
    await expect(page.getByText(/Warnung: .*Marge|Fehler: .*Marge|negativ/i).first()).toBeVisible();
    await page.getByRole("button", { name: "Freigabe beantragen" }).click();
    await expect(page.getByText("Freigabe beantragt")).toBeVisible();
  });

  test("Marktleitung gibt frei, der Preis gilt sofort", async ({ page }) => {
    await login(page, "marktleitung@demo.mueller-one.local");
    await page.goto("/pricing/approvals");
    await expect(page.getByRole("heading", { name: "Preisfreigaben" })).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    const card = page.locator("section").filter({ hasText: "Winkelschleifer 125 mm, 900 W" });
    await card.getByRole("button", { name: "Freigeben" }).click();
    await expect(page.locator("section").filter({ hasText: "Winkelschleifer 125 mm, 900 W" })).toHaveCount(0);

    await page.goto("/pricing?q=100003");
    await expect(page.getByRole("row").filter({ hasText: "Winkelschleifer" })).toContainText("29,99");
  });

  test("Etiketten drucken und Auszeichnung bestätigen", async ({ page }) => {
    await login(page, "lager@demo.mueller-one.local");
    await page.goto("/labels");
    await expect(page.getByRole("heading", { name: "Preisschilder und Etiketten" })).toBeVisible();
    // Die freigegebene Preisänderung hat automatisch einen Auftrag erzeugt
    await expect(page.getByText("Preisänderung").first()).toBeVisible();
    await expectNoSeriousA11yViolations(page);

    await page.getByRole("button", { name: "Neuer Druckauftrag" }).click();
    const dialog = page.getByRole("dialog", { name: "Neuer Druckauftrag" });
    const search = dialog.getByLabel("Artikel suchen oder Barcode scannen");
    await search.fill("100003");
    await search.press("Enter");
    await expect(dialog.getByRole("list", { name: "Ausgewählte Artikel" })).toContainText("Winkelschleifer");
    await dialog.getByLabel("Etiketten je Artikel").fill("2");
    await dialog.getByRole("button", { name: "Auftrag anlegen" }).click();

    await expect(page).toHaveURL(/\/labels\/jobs\//);
    await expect(page.getByRole("cell", { name: "29,99 €" })).toBeVisible();
    await expect(page.getByRole("img", { name: "Winkelschleifer 125 mm, 900 W" })).toBeVisible();

    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Drucken (PDF)" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^etiketten-.*\.pdf$/);
    await expect(page.getByText("Gedruckt", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Auszeichnung bestätigen" }).click();
    await expect(page.getByText("Ausgezeichnet", { exact: true })).toBeVisible();
  });
});
