# MÜLLER ONE

Warenwirtschafts- und Steuerungssystem für einen Baumarkt. Stand: **Phase 5 (Kundenaufträge, Sortimentsanalyse, Retouren, Flächen)** – Artikelmanagement, Preiskalkulation mit Vier-Augen-Freigabe, Label Studio (Preisschilder als PDF), Bestandsführung mit unveränderlichem Bestandsbuch, Wareneingang per Scanner und Inventur mit Blindzählung, Lieferantenstamm, Bestellvorschlag nach Bestellpunktverfahren, Bestellungen mit Freigabe und PDF-Bestellschein sowie Wareneingang gegen die Bestellung, Kundenstamm, Angebote und Kundenaufträge mit Reservierung, Fehlware-Bestellung und Ausgabe an den Kunden sowie ABC/XYZ-Sortimentsanalyse mit Langsamdrehern Kunden- und Lieferantenretouren mit Gutschrift sowie Flächenmanagement mit Marktplan, Regalen und Facing-Hinweisen. Die Kassenübergabe gibt es nur als Test-CSV. Alle anderen Module sind in der Oberfläche als „geplant“ gekennzeichnet und noch nicht funktionsfähig.

## Schnellstart

```bash
cp .env.example .env          # BETTER_AUTH_SECRET setzen
docker compose up -d db
npm install
npm run db:migrate
npm run db:seed               # DEMODATEN, nur für Entwicklung
npm run dev                   # http://localhost:3000
```

Anmeldung z. B. mit `admin@demo.mueller-one.local` / `Demo-Passwort-2026!` (weitere Demo-Rollen: `stammdaten@`, `einkauf@`, `lager@`, `marktleitung@`, `verkauf@` jeweils `…demo.mueller-one.local`).

## Tests

```bash
npm run lint && npm run typecheck
npm run test:unit
npm run test:integration      # benötigt die Testdatenbank aus docker compose
npm run test:e2e              # Playwright mit installiertem Chrome
```

## Dokumentation

Siehe [docs/README.md](docs/README.md): Architektur, Datenmodell, Roadmap, Berechtigungen, Risiken, Backlog, Entwicklung und Sicherheit.

## Technik

Next.js 16, React 19, TypeScript, Tailwind CSS 4, Prisma 7 mit PostgreSQL 17, better-auth, Zod, Vitest, Playwright, Docker.

Die Software erhebt keinen Anspruch auf Rechtskonformität (z. B. GoBD, DSGVO, KassenSichV). Eine eigene Kassen- oder TSE-Lösung ist nicht vorgesehen.
