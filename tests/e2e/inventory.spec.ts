import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations, login } from "./helpers";

/**
 * Phase 3: Wareneingang mit Scan und Differenzen, Inventur mit Blindzählung.
 * Die Tests laufen nacheinander und bauen aufeinander auf.
 */
test.describe.serial("Bestand, Wareneingang und Inventur", () => {
  test("Bestandsübersicht zeigt Demobestände", async ({ page }) => {
    await login(page, "lager@demo.mueller-one.local");
    await page.goto("/inventory");
    await expect(page.getByRole("heading", { name: "Bestände" })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "Akku-Bohrschrauber" })).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    for (const [url, heading] of [["/inventory/journal", "Buchungsjournal"], ["/inventory/reservations", "Reservierungen"], ["/inventory/post", "Bestandsbuchung erfassen"]] as const) {
      await page.goto(url);
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
    await page.goto("/inventory/reservations");
    await expect(page.getByRole("row").filter({ hasText: "Kunde Mustermann" })).toBeVisible();
  });

  test("Lager erfasst und bucht einen Wareneingang mit Scanner", async ({ page }) => {
    await login(page, "lager@demo.mueller-one.local");
    await page.goto("/goods-receipts");
    await expect(page.getByRole("heading", { name: "Wareneingang", exact: true })).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.getByRole("button", { name: "Neuer Wareneingang" }).click();

    await page.getByLabel("Lieferant").selectOption({ label: "L1002 · Sanitär-Großhandel Süd (Demo)" });
    await page.getByLabel("Lieferscheinnummer").fill("E2E-LS-1");
    await page.getByRole("button", { name: "Wareneingang anlegen" }).click();
    await expect(page).toHaveURL(/\/goods-receipts\/[0-9a-f-]{36}/);

    const code = page.getByLabel("Barcode oder Artikelnummer");
    await code.fill("200001");
    await code.press("Enter");
    await expect(page.getByText(/Einhebel-Waschtischarmatur/).first()).toBeVisible();
    await code.fill("200001");
    await code.press("Enter");
    await expect(page.getByText("2 Scan(s)")).toBeVisible();

    await code.fill("200010");
    await page.getByLabel(/Beschädigt \(geht in den Bestand/).check();
    await code.press("Enter");
    await expect(page.getByRole("row").filter({ hasText: "HT-Rohr" }).first()).toBeVisible();
    await expect(page.getByRole("cell", { name: "Beschädigt", exact: true })).toBeVisible();
    await expectNoSeriousA11yViolations(page);

    await page.getByRole("button", { name: "Wareneingang buchen" }).click();
    await expect(page.getByText(/^Gebucht am/)).toBeVisible();
    await expect(page.getByText(/Etikett\(en\) im Druckauftrag|Keine neuen Preisschilder/)).toBeVisible();

    const putaway = page.getByRole("button", { name: /Einhebel-Waschtischarmatur.* eingeräumt/ });
    await putaway.click();
    await expect(putaway).toHaveCount(0);
  });

  test("Marktleitung startet eine blinde Teilinventur", async ({ page }) => {
    await login(page, "marktleitung@demo.mueller-one.local");
    await page.goto("/stocktaking");
    await expect(page.getByRole("heading", { name: "Inventur", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Neue Inventur" }).click();
    await page.getByLabel("Bezeichnung").fill("E2E Elektro C-01-01");
    await page.getByLabel("Lager").selectOption({ label: "M01 · Verkaufsfläche" });
    await page.getByRole("checkbox", { name: "C-01-01" }).check();
    await page.getByRole("button", { name: "Inventur starten" }).click();
    await expect(page).toHaveURL(/\/stocktaking\/[0-9a-f-]{36}/);
    await expect(page.getByText(/sind bis zur Buchung gesperrt/)).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("Lager zählt blind (ohne Buchbestand)", async ({ page }) => {
    await login(page, "lager@demo.mueller-one.local");
    await page.goto("/stocktaking");
    await page.getByRole("link", { name: /E2E Elektro C-01-01/ }).click();
    await expect(page.getByRole("columnheader", { name: "Buchbestand" })).toHaveCount(0);
    await page.getByLabel("Barcode oder Artikelnummer").fill("300001");
    await page.getByLabel("Gezählte Menge").fill("80");
    await page.getByRole("button", { name: "Zählung speichern" }).click();
    await expect(page.getByText(/gespeichert|gezählt/i).first()).toBeVisible();
    await expect(page.getByText("1 von 1 gezählt")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("Marktleitung sieht Differenzen und bucht", async ({ page }) => {
    await login(page, "marktleitung@demo.mueller-one.local");
    await page.goto("/stocktaking");
    await page.getByRole("link", { name: /E2E Elektro C-01-01/ }).click();
    await expect(page.getByRole("columnheader", { name: "Buchbestand" })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "LED-Leuchtmittel E27" })).toContainText("-4");
    await page.getByRole("button", { name: "Differenzen buchen und Sperre aufheben" }).click();
    await expect(page.getByText(/^Gebucht am/)).toBeVisible();

    await page.goto("/inventory?q=300001");
    await expect(page.getByRole("row").filter({ hasText: "LED-Leuchtmittel E27" })).toContainText("80");
  });
});
