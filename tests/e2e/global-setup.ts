import { execSync } from "node:child_process";

/** Testdatenbank migrieren, leeren und mit Demodaten befüllen. */
export default function globalSetup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !/test/i.test(new URL(url).pathname)) throw new Error("TEST_DATABASE_URL muss auf eine Testdatenbank zeigen.");
  const env = { ...process.env, DATABASE_URL: url, SEED_ALLOW_PRODUCTION: "1" };
  execSync("npx prisma migrate deploy", { env, stdio: "inherit" });
  execSync("npx tsx tests/support/reset-test-db.ts", { env, stdio: "inherit" });
  execSync("npx tsx prisma/seed.ts", { env, stdio: "inherit" });
  execSync("npx tsx tests/support/enroll-e2e-mfa.ts", { env, stdio: "inherit" });
}
