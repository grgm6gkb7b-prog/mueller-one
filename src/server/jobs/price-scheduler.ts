import { releaseExpiredReservations } from "@/modules/inventory/reservations";
import { runPriceScheduler } from "@/modules/pricing/scheduler";

const globalState = globalThis as unknown as { __priceSchedulerTimer?: NodeJS.Timeout };

export function startPriceScheduler() {
  const seconds = Number(process.env.PRICE_SCHEDULER_INTERVAL_SECONDS ?? 60);
  if (!Number.isFinite(seconds) || seconds <= 0 || !process.env.DATABASE_URL) return;
  if (globalState.__priceSchedulerTimer) return; // Hot Reload: nur ein Timer je Prozess
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await runPriceScheduler();
      if (r.activated || r.ended) console.info(`[preis-scheduler] ${r.activated} Preise wirksam, ${r.ended} befristete Preise beendet`);
      // Abgelaufene Reservierungen geben ihre Menge wieder frei (Ledger-Buchung RESERVATION_RELEASE)
      const res = await releaseExpiredReservations();
      if (res.released || res.failed) console.info(`[scheduler] ${res.released} Reservierungen abgelaufen, ${res.failed} fehlgeschlagen`);
    } catch (e) {
      console.error("[preis-scheduler] Fehler", e);
    } finally {
      running = false;
    }
  };
  globalState.__priceSchedulerTimer = setInterval(tick, seconds * 1000);
  globalState.__priceSchedulerTimer.unref?.();
  void tick();
}
