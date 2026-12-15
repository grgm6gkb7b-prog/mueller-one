/**
 * Baut den Jahresverlauf der Demodaten im Hintergrund auf (siehe seed-year.ts).
 * Wird von docker/demo/start.sh nach dem Serverstart aufgerufen. Damit ein kostenloser Hoster den
 * Dienst währenddessen nicht schlafen legt, ruft der Lauf alle vier Minuten den eigenen Health-Check auf.
 */
import "dotenv/config";
import { db } from "../src/server/db";
import { seedYear } from "./seed-year";

async function main() {
  const org = await db.organization.findFirst({ where: { isDemo: true } });
  if (!org) return;
  const url = process.env.RENDER_EXTERNAL_URL ?? process.env.BETTER_AUTH_URL;
  const timer = url ? setInterval(() => void fetch(`${url}/api/health`).catch(() => undefined), 4 * 60_000) : null;
  try {
    const bons = await seedYear(org.id);
    console.log(bons ? `[Jahresverlauf] ${bons} Kassenbons angelegt.` : "[Jahresverlauf] bereits vollständig.");
  } finally {
    if (timer) clearInterval(timer);
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error("[Jahresverlauf] Fehler:", e);
    process.exit(1);
  });
