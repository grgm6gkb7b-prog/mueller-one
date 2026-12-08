import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("Tablet-Ansicht: Navigation per Menü und Artikelliste bedienbar", async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 1000 });
  await login(page);
  await page.getByRole("button", { name: "Navigation öffnen" }).click();
  await page.getByRole("dialog", { name: "Navigation" }).getByRole("link", { name: "Product Intelligence" }).click();
  await expect(page.getByRole("heading", { name: "Artikel", exact: true })).toBeVisible();
});
