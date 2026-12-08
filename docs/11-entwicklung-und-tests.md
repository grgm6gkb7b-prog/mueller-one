# 11 – Entwicklung, Build und Tests

## Voraussetzungen

- Node.js 22, npm 10
- Docker mit Docker Compose (für PostgreSQL 17)

## Lokale Einrichtung

```bash
cp .env.example .env          # BETTER_AUTH_SECRET setzen (z. B. openssl rand -base64 32)
docker compose up -d db       # PostgreSQL 17 inkl. Testdatenbank mueller_one_test
npm install                   # erzeugt auch den Prisma-Client
npm run db:migrate            # Migrationen anwenden
npm run db:seed               # DEMODATEN laden (nur Entwicklung)
npm run dev                   # http://localhost:3000
```

Demo-Anmeldungen (alle Passwort `Demo-Passwort-2026!`, änderbar über `SEED_DEMO_PASSWORD`):

| Benutzer | Rolle |
|---|---|
| admin@demo.mueller-one.local | Administration |
| stammdaten@demo.mueller-one.local | Stammdatenpflege |
| einkauf@demo.mueller-one.local | Einkauf |
| lager@demo.mueller-one.local | Lager |

Der Seed verweigert die Ausführung bei `NODE_ENV=production`, außer `SEED_ALLOW_PRODUCTION=1` ist gesetzt.

## Komplettes System per Docker

```bash
BETTER_AUTH_SECRET=... docker compose --profile app up --build
```

Dienste: `db` (PostgreSQL), `migrate` (einmalig `prisma migrate deploy`), `app` (Next.js standalone, Port 3000, Healthcheck `/api/health`).

## Befehle

| Befehl | Zweck |
|---|---|
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript ohne Ausgabe |
| `npm run build` | Produktionsbuild |
| `npm run test:unit` | Unit-Tests (ohne Datenbank) |
| `npm run test:integration` | Integrationstests gegen `TEST_DATABASE_URL` |
| `npm run test:e2e` | Playwright-Tests (Desktop und Tablet, inkl. axe-Prüfung) |
| `npm run db:migrate:dev` | Neue Migration erzeugen (nur Entwicklung) |

## Teststrategie

- **Unit-Tests** (`src/**/*.test.ts`): GTIN-Prüfziffern, Validierungsschemas, Qualitätsbewertung, Rechte-Matrix, Importzuordnung und -parser, Änderungsdiff.
- **Integrationstests** (`tests/integration`): echte PostgreSQL-Datenbank. Prüfen Anlage, Bearbeitung, optimistische Sperre, Mandantentrennung, Rechte, Änderungshistorie, Lösch- und Änderungsschutz per Trigger, Suche, Import (Validierung, Dubletten, Idempotenz), Export und die REST-API inklusive Fehlercodes.
- **E2E-Tests** (`tests/e2e`): Anmeldung, Artikel anlegen, bearbeiten, suchen, Historie, Import-Assistent, responsive Darstellung, automatisierte Barrierefreiheitsprüfung mit axe.
- Die Test-Setups brechen ab, wenn der Datenbankname nicht „test“ enthält, damit keine Entwicklungsdaten gelöscht werden.

## Tatsächliche Ergebnisse (Stand 08.12.2026)

| Prüfung | Ergebnis |
|---|---|
| ESLint | ohne Befund |
| TypeScript | ohne Fehler |
| `next build` | erfolgreich |
| Unit-Tests | 42 bestanden |
| Integrationstests | 44 bestanden (PostgreSQL 17) |
| E2E (Playwright, Chrome) | 8 bestanden |
| Migrationen | `prisma migrate deploy` auf leerer Datenbank erfolgreich |
| Docker-Image `runner` | gebaut, Healthcheck, Login und API geprüft |

**Nicht geprüft:** das Docker-Ziel `migrate` (in der Entwicklungsumgebung war der Paketdownload im Container gesperrt), Lasttests, Tests in Safari/Firefox sowie Tests auf echten Tablets und Scannern.
