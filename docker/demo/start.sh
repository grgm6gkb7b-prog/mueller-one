#!/bin/sh
# Startskript der Online-Testversion: Datenbank vorbereiten, Demodaten einspielen, Server starten.
# Die Demodaten sind synthetisch; der Produktionsschutz des Seeds wird hier bewusst übergangen.
set -e
# Render stellt die öffentliche Adresse bereit; die Anmeldung braucht sie als BETTER_AUTH_URL.
if [ -z "$BETTER_AUTH_URL" ] && [ -n "$RENDER_EXTERNAL_URL" ]; then
  export BETTER_AUTH_URL="$RENDER_EXTERNAL_URL"
fi
echo "[demo] Migrationen ..."
npx prisma migrate deploy
echo "[demo] Demodaten (werden nur beim ersten Start angelegt) ..."
SEED_ALLOW_PRODUCTION=1 SEED_SKIP_YEAR=1 npx tsx prisma/seed.ts
# Ein ganzes Geschäftsjahr dauert auf kleinen Servern lange: im Hintergrund, fortsetzbar nach Neustarts
echo "[demo] Jahresverlauf der Demodaten läuft im Hintergrund ..."
(SEED_ALLOW_PRODUCTION=1 node --max-old-space-size=128 --import tsx prisma/seed-year-run.ts || true) &
echo "[demo] Server startet auf Port ${PORT:-3000}"
exec node --max-old-space-size=200 .next/standalone/server.js
