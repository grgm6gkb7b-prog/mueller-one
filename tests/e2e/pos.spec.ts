import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations, login } from "./helpers";

/**
 * Phase 5: Kasse (Entscheidung E1, TSE-Simulation). Die Demodaten enthalten die geschlossene Kasse K1
 * mit vier Demo-Tagesabschlüssen; die Bonnummern werden daher nicht fest erwartet.
 */
test.describe.serial("Kasse", () => {
  test("Verkauf öffnet die Kasse, scannt, kassiert bar mit Rückgeld und macht den Tagesabschluss", async ({ page }) => {
    await login(page, "verkauf@demo.mueller-one.local");
    await page.goto("/pos");
    await expect(page.getByRole("heading", { level: 1, name: /Kasse K1/ })).toBeVisible();
    await page.getByLabel("Wechselgeld in der Kasse (€)").fill("150");
    await page.getByRole("button", { name: "Kasse K1 öffnen" }).click();
    await expect(page.getByRole("button", { name: "Hinzufügen" })).toBeVisible();
    await expectNoSeriousA11yViolations(page);

    const scan = page.getByLabel("Artikel erfassen");
    await scan.fill("2*500001");
    await scan.press("Enter");
    await expect(page.getByRole("row").filter({ hasText: "500001" })).toBeVisible();
    await expect(page.getByTestId("pos-total")).not.toHaveText("0,00 €");
    await expectNoSeriousA11yViolations(page);

    await page.getByRole("button", { name: "100,00 €" }).click();
    await page.getByRole("button", { name: "Bar bezahlen" }).click();
    const done = page.getByText(/Bon K1-\d{6} abgeschlossen/);
    await expect(done).toBeVisible();
    const number = (await done.textContent())!.match(/K1-\d{6}/)![0];
    await expect(page.getByTestId("pos-change")).toContainText("Rückgeld");
    await expect(page.getByRole("link", { name: "Bon drucken" })).toBeVisible();

    await page.goto("/pos/receipts");
    await expect(page.getByRole("row").filter({ hasText: number })).toContainText("abgeschlossen");
    await page.getByRole("link", { name: number }).click();
    await expect(page.getByText("Signaturzähler")).toBeVisible();
    await expectNoSeriousA11yViolations(page);

    await page.goto("/pos");
    await page.getByRole("link", { name: "Tagesabschluss" }).click();
    await expect(page.getByRole("heading", { level: 1, name: /X-Bon Kasse K1/ })).toBeVisible();
    await page.getByLabel("Gezähltes Bargeld (€)").fill("1000");
    await expect(page.getByText(/Differenz:/)).toBeVisible();
    await page.getByRole("button", { name: /Tagesabschluss \(Z-Bon\) erstellen/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: /Z-Bon Kasse K1/ })).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("Marktleitung exportiert den Tagesabschluss nach DSFinV-K", async ({ page }) => {
    await login(page, "marktleitung@demo.mueller-one.local");
    await page.goto("/pos/export");
    await expect(page.getByRole("heading", { level: 1, name: "DSFinV-K-Export" })).toBeVisible();
    await expect(page.getByLabel("Firmenname (wie im Handelsregister)")).toHaveValue("Baumarkt Müller GmbH (Demo)");
    await expect(page.getByTestId("export-preview")).toContainText(/Tagesabschl/);
    await expect(page.getByText("Trainingsbelege im Zeitraum")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "ZIP herunterladen" }).click();
    expect((await download).suggestedFilename()).toMatch(/^DSFinV-K_\d{4}-\d{2}-01_\d{4}-\d{2}-\d{2}\.zip$/);
    await expect(page.getByText(/wurde heruntergeladen/)).toBeVisible();
  });

  test("Lager sieht die Kasse nicht", async ({ page }) => {
    await login(page, "lager@demo.mueller-one.local");
    await page.goto("/pos");
    await expect(page.getByText("Keine Berechtigung", { exact: true })).toBeVisible();
  });
});
