# Ausgangslage (Prüfung von Repository und Umgebung)

Stand: 08.12.2026

- **Repository:** Es existierte noch kein Repository. Angelegt wurde das private GitHub-Repository
  `mueller-one`; der Code entsteht auf dem Branch `feature/phase0-artikelmanagement` und wird per Pull Request
  nach `main` übernommen.
- **Entwicklungsumgebung (geprüft):** Node.js 22, npm 10, Docker 29 mit Compose, PostgreSQL 17 im Container,
  Google Chrome für Browser-Tests.
- **Ergebnis:** Neuaufbau als Next.js-Anwendung (App Router, TypeScript) nach dem vorgegebenen Technologierahmen.

## Verwendete Versionen

| Komponente | Version | Hinweis |
| --- | --- | --- |
| Next.js | 16.5.1 | App Router, Proxy (früher Middleware) |
| React | 19.3 | |
| TypeScript | 5.9 | strict |
| Tailwind CSS | 4.3 | Designtokens in `src/app/globals.css` |
| shadcn/ui-Muster | – | Komponenten nach shadcn-Konventionen (Radix UI, CVA) in `src/components/ui`; die shadcn-CLI-Registry war aus der Build-Umgebung nicht erreichbar, die Komponenten wurden daher direkt im Repository angelegt |
| Prisma ORM | 7.10.1 | `prisma-client`-Generator, Treiberadapter `@prisma/adapter-pg` |
| PostgreSQL | 17 | Erweiterung `pg_trgm` für die Suche |
| Better Auth | 1.7 | E-Mail/Passwort, Datenbanksitzungen, Rate Limiting |
| Zod | 4.6 | Validierung und OpenAPI-Schemas |
| Vitest | 5.1 | Unit- und Integrationstests |
| Playwright | 1.65 | End-to-End-Tests, axe-core für Barrierefreiheit |
| Lucide, Recharts, cmdk, ExcelJS, PapaParse | aktuell | Icons, Diagramme, Befehlspalette, Excel/CSV |

Prisma 8 lag nur als Release Candidate vor und wurde deshalb nicht verwendet.
