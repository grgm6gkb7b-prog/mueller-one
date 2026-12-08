import { config as loadEnv } from "dotenv";
import { defineConfig, devices } from "@playwright/test";

loadEnv({ quiet: true });

const PORT = 3100;
const testDb = process.env.TEST_DATABASE_URL;

/**
 * End-to-End-Tests gegen einen produktionsnahen Build (`npm run build` vorher ausführen).
 * Die Tests verwenden die Testdatenbank (TEST_DATABASE_URL), die vorher zurückgesetzt und
 * mit Demodaten befüllt wird. Browser: lokal installiertes Google Chrome (channel "chrome").
 */
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  globalSetup: "./tests/e2e/global-setup.ts",
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop-chrome", use: { ...devices["Desktop Chrome"], channel: "chrome" } },
    { name: "tablet", use: { ...devices["Desktop Chrome"], channel: "chrome", viewport: { width: 820, height: 1180 }, hasTouch: true }, testMatch: /responsive\.spec\.ts/ },
  ],
  webServer: {
    command: `npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      DATABASE_URL: testDb ?? "",
      BETTER_AUTH_URL: `http://localhost:${PORT}`,
      BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? "",
      NODE_ENV: "production",
      // Die Suite meldet sich öfter als 10-mal pro Minute an (mehrere Rollen).
      AUTH_SIGNIN_RATE_LIMIT: "50",
    },
  },
});
