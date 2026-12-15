import path from "node:path";
import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations, login } from "./helpers";

test.describe("Artikelmanagement (vertikaler Durchstich)", () => {
  test("Anmeldung schützt die Anwendung", async ({ page }) => {
    await page.goto("/products");
    await expect(page).toHaveURL(/\/login\?next=%2Fproducts/);
    await page.getByLabel("E-Mail-Adresse").fill("admin@demo.mueller-one.local");
    await page.getByLabel("Passwort").fill("falsches-passwort-123");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Anmeldung fehlgeschlagen" })).toBeVisible();
  });

  test("Artikel anlegen, suchen, bearbeiten und Historie einsehen", async ({ page }) => {
    await login(page);
    await expect(page.getByRole("heading", { name: /Guten Tag/ })).toBeVisible();
    await expect(page.getByText("DEMODATEN", { exact: false }).first()).toBeVisible();

    // Anlegen mit ungültiger GTIN -> verständliche Fehlermeldung
    await page.goto("/products/new");
    await page.getByLabel("Interne Artikelnummer").fill("E2E-001");
    await page.getByLabel("Artikelbezeichnung").fill("Schlauchschelle 20–32 mm, 10 Stück");
    await page.getByLabel("GTIN/EAN (Haupt-Barcode)").fill("4006381333932");
    await page.getByRole("button", { name: "Artikel anlegen" }).click();
    await expect(page.getByText(/Prüfziffer stimmt nicht/)).toBeVisible();

    // Korrigieren und speichern
    await page.getByLabel("GTIN/EAN (Haupt-Barcode)").fill("4006381333931");
    await page.getByLabel("Mindestbestand").fill("10");
    await page.getByLabel("Zielbestand").fill("40");
    await page.getByRole("button", { name: "Artikel anlegen" }).click();
    await expect(page.getByText("Der Artikel wurde gespeichert.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Schlauchschelle 20–32 mm, 10 Stück" })).toBeVisible();

    // Barcode-Scan über die globale Suche führt direkt zum Artikel
    await page.goto("/control-center");
    const search = page.getByRole("searchbox", { name: /Globale Artikelsuche/ });
    await search.fill("4006381333931");
    await search.press("Enter");
    await expect(page.getByRole("heading", { name: "Schlauchschelle 20–32 mm, 10 Stück" })).toBeVisible();

    // Bearbeiten
    await page.getByRole("link", { name: "Bearbeiten" }).click();
    await page.getByLabel("Artikelbezeichnung").fill("Schlauchschelle Edelstahl 20–32 mm, 10 Stück");
    await page.getByRole("button", { name: "Änderungen speichern" }).click();
    await expect(page.getByText("Der Artikel wurde gespeichert.")).toBeVisible();

    // Änderungshistorie
    await page.getByRole("tab", { name: /Änderungshistorie/ }).click();
    const update = page.getByRole("tabpanel").getByRole("listitem").filter({ has: page.getByText("Geändert", { exact: true }) });
    await expect(update).toHaveCount(1);
    await expect(update.getByRole("row", { name: /Artikelbezeichnung/ })).toContainText("Schlauchschelle 20–32 mm, 10 Stück");
    await expect(update.getByRole("row", { name: /Artikelbezeichnung/ })).toContainText("Schlauchschelle Edelstahl 20–32 mm, 10 Stück");
    await expect(page.getByRole("tabpanel").getByText("Angelegt", { exact: true })).toBeVisible();

    // Suche in der Artikelliste
    await page.goto("/products?q=edelstahl");
    await expect(page.getByRole("link", { name: "Schlauchschelle Edelstahl 20–32 mm, 10 Stück" })).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("Varianten, Zubehör und Alternativen am Artikel pflegen", async ({ page }) => {
    await login(page);
    const search = page.getByRole("searchbox", { name: /Globale Artikelsuche/ });
    await search.fill("100001");
    await search.press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: /Akku-Bohrschrauber/ })).toBeVisible();
    await page.getByRole("tab", { name: /Varianten und Bezüge/ }).click();
    // Demodaten: Alternative Schlagbohrmaschine, Zubehör Bit-Set
    await expect(page.getByRole("link", { name: "100002" })).toBeVisible();
    await expect(page.getByRole("link", { name: "100010" })).toBeVisible();

    await page.getByLabel("Art", { exact: true }).selectOption("ACCESSORY");
    const rel = page.getByLabel("Artikel suchen oder Barcode scannen");
    await rel.fill("100021");
    await rel.press("Enter");
    await page.getByRole("button", { name: "Bezug hinzufügen" }).click();
    await expect(page.getByRole("link", { name: "100021" })).toBeVisible();

    const variant = page.getByLabel("Artikel als Variante zuordnen suchen oder Barcode scannen");
    await variant.fill("100012");
    await variant.press("Enter");
    await page.getByLabel("Merkmale", { exact: true }).fill("Länge: 60 cm");
    await page.getByRole("button", { name: "Variante zuordnen", exact: true }).click();
    await expect(page.getByLabel("Merkmale von 100012")).toHaveValue("Länge: 60 cm");
    await expectNoSeriousA11yViolations(page);

    await page.getByRole("link", { name: "100012" }).click();
    await page.getByRole("tab", { name: /Varianten und Bezüge/ }).click();
    await expect(page.getByText("Variante von")).toBeVisible();
    await expect(page.getByText("Varianten werden beim Hauptartikel gepflegt.")).toBeVisible();
  });

  test("Import mit Testimport und Übernahme", async ({ page }) => {
    await login(page);
    await page.goto("/products/import");
    await page.getByLabel("Datei").setInputFiles(path.join(process.cwd(), "public/vorlagen/artikel-import-vorlage.csv"));
    await page.getByRole("button", { name: "Hochladen" }).click();
    await expect(page.getByText("2. Spalten zuordnen")).toBeVisible();
    await page.getByRole("button", { name: "Testimport durchführen" }).click();
    await expect(page.getByText("1 neu")).toBeVisible();
    await page.getByRole("button", { name: /Datensätze übernehmen/ }).click();
    await expect(page.getByText("Import übernommen")).toBeVisible();
    await expect(page.getByText("1 Artikel angelegt")).toBeVisible();
    await page.goto("/products?q=600001");
    await expect(page.getByRole("link", { name: /Spachtel Edelstahl/ })).toBeVisible();
  });

  test("Lager-Rolle darf lesen, aber nicht anlegen", async ({ page }) => {
    await login(page, "lager@demo.mueller-one.local");
    await page.goto("/products");
    await expect(page.getByRole("link", { name: "Neuer Artikel" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Zement CEM II/ })).toBeVisible();
    await page.goto("/products/new");
    await expect(page.getByText("Keine Berechtigung")).toBeVisible();
    const res = await page.request.post("/api/v1/products", { data: { articleNumber: "X1", name: "Test" } });
    expect(res.status()).toBe(403);
  });

  test("Geplante Module sind gekennzeichnet und ohne Scheinfunktionen", async ({ page }) => {
    await login(page);
    await page.getByText(/^Geplant \(\d+\)$/).click();
    await page.getByRole("link", { name: /Aktionen/ }).click();
    await expect(page.getByText("Dieses Modul ist noch nicht verfügbar")).toBeVisible();
    await expect(page.getByText(/Geplant · Phase 5/)).toBeVisible();
    await expect(page.locator("main").getByRole("button")).toHaveCount(0);
  });

  test("Befehlspalette, Tastatursteuerung und Dunkelmodus", async ({ page }) => {
    await login(page);
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: "Befehlspalette" });
    await expect(palette).toBeVisible();
    await page.keyboard.type("Rasenmäher");
    await expect(palette.getByText("Rasenmäher Elektro 1.600 W, 38 cm")).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Rasenmäher Elektro 1.600 W, 38 cm" })).toBeVisible();

    await page.getByRole("button", { name: /Dunklen Modus aktivieren|Hellen Modus aktivieren/ }).click();
    const cls = await page.locator("html").getAttribute("class");
    expect(cls ?? "").toMatch(/dark|light/);
    await expectNoSeriousA11yViolations(page);
  });
});
