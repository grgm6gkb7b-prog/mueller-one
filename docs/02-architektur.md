# Systemarchitektur

## Leitentscheidungen

1. **Modularer Monolith.** Eine Next.js-Anwendung, eine PostgreSQL-Datenbank. Fachliche Domänen liegen in
   getrennten Modulen (`src/modules/<domäne>`) mit klaren Schnittstellen. Eine spätere Herauslösung einzelner
   Domänen bleibt möglich, ist aber nicht das Ziel.
2. **Geschäftslogik nur serverseitig.** Seiten und REST-Endpunkte rufen ausschließlich Service-Funktionen auf.
   Jede Service-Funktion erhält einen Sicherheitskontext (Benutzer, Organisation, Rechte) und prüft selbst.
3. **Datenbank als letzte Verteidigungslinie.** Fachliche Regeln, die nie verletzt werden dürfen
   (Eindeutigkeit, nicht-negative Parameter, Löschschutz, unveränderliches Protokoll), sind zusätzlich als
   Constraints und Trigger in PostgreSQL abgesichert.
4. **Keine versteckten Daten.** Kennzahlen werden nur aus vorhandenen Daten berechnet. Demodaten liegen in einem
   eigenen, sichtbar gekennzeichneten Mandanten.

## Überblick

```mermaid
flowchart LR
  subgraph Client["Browser (Desktop, Tablet, Smartphone, Scanner als Tastatur)"]
    UI["React-Oberfläche<br/>Server- und Client-Komponenten"]
  end
  subgraph App["Next.js-Anwendung (Node.js)"]
    PX["Proxy<br/>optimistische Sitzungsprüfung"]
    RSC["Seiten (Server Components)"]
    API["REST-API /api/v1<br/>OpenAPI 3.1"]
    AUTH["Better Auth<br/>/api/auth/*"]
    subgraph Modules["Fachmodule (src/modules)"]
      PROD["products<br/>Service, Validierung, Qualität, Import, Export"]
      NEXT["weitere Domänen<br/>(geplant)"]
    end
    AUTHZ["Autorisierung<br/>Kontext + Rechteprüfung"]
  end
  DB[("PostgreSQL 17<br/>Constraints, Trigger, pg_trgm")]
  REDIS[("Redis Job Queue<br/>(geplant, Phase 6)")]
  EXT["Externe Systeme<br/>Kasse, EDI, DATEV (geplant)"]

  UI --> PX --> RSC
  UI -->|fetch JSON| API
  UI --> AUTH
  RSC --> AUTHZ
  API --> AUTHZ
  AUTHZ --> PROD
  PROD --> DB
  AUTH --> DB
  NEXT -.-> REDIS
  NEXT -.-> EXT
```

## Schichten und Verzeichnisse

| Schicht | Verzeichnis | Verantwortung |
| --- | --- | --- |
| Oberfläche | `src/app/(app)`, `src/components` | Darstellung, Formulare, keine Geschäftsregeln (Ausnahme: Vorschau des Qualitäts-Scores mit derselben Funktion wie der Server) |
| API | `src/app/api/v1` | HTTP-Abbildung, Authentifizierung, einheitliche Fehlerantworten (`src/server/api.ts`) |
| Fachlogik | `src/modules/<domäne>` | Validierung (Zod), Regeln, Transaktionen, Änderungshistorie |
| Querschnitt | `src/server` | Datenbankzugriff, Authentifizierung, Autorisierung, Fehlerklassen, OpenAPI |
| Persistenz | `prisma/` | Schema, versionierte Migrationen, Demodaten |

### Ablauf einer schreibenden Anfrage (Beispiel Artikel ändern)

1. `PUT /api/v1/products/{id}` → `withAuth` ermittelt die Sitzung und lädt Benutzer, Rollen und Rechte aus der Datenbank.
2. `updateProduct(ctx, id, body)` prüft `product.update` (bei Statuswechsel zusätzlich `product.status`).
3. Zod validiert und normalisiert die Eingaben, feldübergreifende Regeln werden geprüft.
4. Referenzen (Warengruppe, Einheiten, Lieferanten) werden innerhalb der Organisation aufgelöst, Eindeutigkeit wird geprüft.
5. In einer Transaktion: Update nur bei passender `version` (optimistische Sperre), abhängige Daten ersetzen,
   Änderungsprotokoll mit Vorher/Nachher schreiben.
6. Fehler werden einheitlich übersetzt: 401, 403, 404, 409 (Konflikt), 422 (Validierung mit Feldfehlern).

## Querschnittsthemen

- **Mandantentrennung:** Jede Abfrage enthält `organization_id` aus dem Sicherheitskontext, nie aus der Anfrage.
- **Nebenläufigkeit:** Optimistische Sperre über `products.version`; atomare Statusübergänge bei Importen
  (`VALIDATED → COMMITTING`) verhindern Doppelbuchungen. Für Bestandsbuchungen (Phase 3) sind Idempotenzschlüssel
  mit Unique-Constraint und Zeilensperren vorgesehen.
- **Geldbeträge und Mengen:** `DECIMAL` in der Datenbank, Strings in der API, keine Gleitkommazahlen.
- **Suche:** Trigramm-GIN-Indizes (`pg_trgm`) auf Bezeichnung, Artikelnummer und Marke; exakte Barcodesuche über
  Unique-Index. Serverseitige Paginierung (max. 100 Einträge je Seite).
- **Internationalisierung:** Deutsch ist Standard; Texte der Fachlogik (Fehlermeldungen, Feldnamen) sind zentral
  (`labels.ts`, Zod-Meldungen). Eine Übersetzungsschicht ist im Backlog (B-UX-05).
- **Caching:** Next.js Cache Components sind bewusst deaktiviert, da nahezu alle Seiten benutzer- und
  mandantenspezifisch sind.

## Betrieb

- **Entwicklung:** `docker compose up -d db`, App lokal mit `npm run dev`.
- **Container:** `Dockerfile` baut ein schlankes Standalone-Image (Ziel `runner`, als Benutzer `node`, mit
  Health-Check `/api/health`). Migrationen laufen in einem eigenen Container (Ziel `migrate`) vor dem App-Start.
- **Konfiguration:** ausschließlich über Umgebungsvariablen (`.env.example`). Geheimnisse nie im Repository.
- **Hintergrundverarbeitung:** In dieser Phase nicht nötig. Redis/BullMQ wird eingeführt, sobald Importe über
  10.000 Zeilen, zeitgesteuerte Preisaktivierung oder Schnittstellen-Wiederholungen umgesetzt werden.
- **KI-Schnittstelle (Phase 6):** austauschbarer Provider-Adapter; das Sprachmodell erhält nur Ergebnisse
  serverseitig definierter, berechtigungsgeprüfter Analysefunktionen, keinen direkten Datenbankzugriff.

## Leistungsziele (langfristig)

500.000 Artikel, 50 Standorte, 200 gleichzeitige Benutzer, Artikelsuche < 1 s. Die Indizes sind dafür ausgelegt;
der Nachweis durch reproduzierbare Lasttests ist für Phase 7 eingeplant (Backlog B-QA-04) und **noch nicht erbracht**.
