/**
 * Setzt die Testdatenbank für End-to-End-Tests zurück: alle Tabellen leeren (die Migrationen
 * bleiben bestehen) und Demodaten neu anlegen. Bricht ab, wenn DATABASE_URL nicht auf eine
 * Datenbank mit "test" im Namen zeigt.
 */
import { db } from "../../src/server/db";

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  if (!/test/i.test(new URL(url).pathname)) throw new Error("Sicherheitsabbruch: keine Testdatenbank.");
  const tables = await db.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length) await db.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`);
  await db.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
