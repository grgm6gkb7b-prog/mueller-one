/**
 * Startet beim Serverstart den Preis-Scheduler (nur Node.js-Laufzeit). Er verarbeitet fällige
 * Preiswechsel (Kassenübergabe, Protokoll) im Abstand von PRICE_SCHEDULER_INTERVAL_SECONDS
 * (Standard 60, 0 = aus). Der Scheduler ist idempotent; laufen mehrere App-Instanzen, wird
 * trotzdem nichts doppelt verarbeitet. Welcher Preis gilt, hängt nicht vom Scheduler ab.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { startPriceScheduler } = await import("./server/jobs/price-scheduler");
  startPriceScheduler();
}
