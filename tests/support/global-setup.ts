import { execSync } from "node:child_process";

/** Migriert die Testdatenbank vor dem Testlauf (gleiche Migrationen wie Produktion). */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL ist nicht gesetzt (siehe .env.example).");
  if (!/test/i.test(new URL(url).pathname)) {
    throw new Error("Sicherheitsabbruch: TEST_DATABASE_URL muss auf eine Datenbank mit 'test' im Namen zeigen.");
  }
  execSync("npx prisma migrate deploy", { env: { ...process.env, DATABASE_URL: url }, stdio: "inherit" });
}
