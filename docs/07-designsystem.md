# Designsystem

## Gestaltungsprinzipien

Ruhig, hochwertig, funktional – inspiriert von Linear, Shopify Polaris, SAP Fiori und Apple. Inhalte vor Dekoration,
klare Hierarchie, großzügige Abstände, tabellarische Ziffern für Zahlen.

## Farben (Tokens in `src/app/globals.css`)

| Token | Hell | Dunkel | Verwendung |
| --- | --- | --- | --- |
| `--foreground` | #1d2024 (Anthrazit) | #e9eaec | Text |
| `--background` / `--surface` | #ffffff / #f6f6f7 | #141619 / #191b1f | Flächen |
| `--primary` | #2a2e34 | #e9eaec | Hauptaktionen |
| `--accent` | #a75f2c (Kupfer) | #d79563 | Akzente, aktive Navigation, Hervorhebungen |
| `--success` / `--warning` / `--danger` | #1f7a4a / #8a5a00 / #b42318 | aufgehellt | Status und Meldungen |
| `--sidebar` | #1f2226 | #101215 | Navigation |

Alle Text-/Hintergrundkombinationen erfüllen WCAG AA (≥ 4,5:1); automatisiert geprüft mit axe-core in den E2E-Tests.
Der Darstellungsmodus folgt dem System und ist per Schalter umstellbar.

## Komponenten (`src/components/ui`)

| Komponente | Zweck |
| --- | --- |
| `Button` | Varianten default, accent, outline, ghost, danger, link; Größe `lg` touch-optimiert (44 px) |
| `Input`, `Textarea`, `NativeSelect`, `Checkbox`, `Label` | Formularelemente mit `aria-invalid`-Darstellung |
| `Card` | Gruppierung von Inhalten |
| `Badge` | Status (Artikelstatus, Datenqualität) |
| `Table` | Datentabellen mit horizontalem Scrollen auf kleinen Geräten |
| `Tabs`, `Dialog` | Radix-UI-basiert, tastaturbedienbar |
| `Alert`, `EmptyState`, `Skeleton`, `PageHeader`, `Kbd` | Rückmeldungen, Leer- und Ladezustände |

Fachkomponenten: `ProductTable` (konfigurierbare Spalten, Sortierung, gespeicherte Filteransichten, Paginierung),
`ProductForm` (Feldfehler direkt am Feld, Live-Vorschau der Datenqualität), `ImportWizard`, `HistoryList`,
`QualityChart` (Recharts).

## Bedienmuster

- **Navigation:** einklappbare Sidebar (Zustand wird gespeichert), auf Smartphones als Menü. Geplante Module sind
  mit „geplant“ gekennzeichnet und führen auf eine Infoseite ohne Bedienelemente.
- **Globale Suche:** im Kopfbereich, Fokus mit `/`. Barcode-Scanner (Tastatur-Emulation mit Enter) springen bei
  exaktem Treffer direkt zum Artikel.
- **Befehlspalette:** `Strg/⌘ + K` – Module, Aktionen und Live-Artikelsuche.
- **Formulare:** Pflichtfelder mit *, Hinweise unter dem Feld, Fehler am Feld und als Zusammenfassung oben;
  Eingaben bleiben bei Fehlern erhalten. Deutsche Dezimalschreibweise (Komma) wird akzeptiert.
- **Zustände:** Ladezustand (Skeleton), Leerzustand mit nächster sinnvoller Aktion, Fehlerseite mit Fehlerkennung,
  Konfliktmeldung bei zwischenzeitlicher Änderung.
- **Export:** Excel und CSV der aktuell gefilterten Liste.

## Barrierefreiheit

Sprunglink „Zum Inhalt springen“, semantische Landmarks, sichtbarer Fokus (Kupfer), `aria-sort` in Tabellen,
`aria-live` für Trefferanzahl, reduzierte Bewegung wird respektiert. Automatisierte Prüfung (WCAG 2.1 A/AA,
Schweregrad „serious“/„critical“) in den E2E-Tests.

## Tastenkürzel

| Kürzel | Aktion |
| --- | --- |
| `Strg/⌘ + K` | Befehlspalette |
| `/` | Globale Suche fokussieren |
| `Enter` in der Suche | Suchen bzw. bei exaktem Barcode direkt zum Artikel |

Individuell konfigurierbare Dashboards und serverseitig gespeicherte Ansichten sind im Backlog.
