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
| marktleitung@demo.mueller-one.local | Marktleitung (darf Preise freigeben) |

Der Seed legt für alle aktiven Demo-Artikel Startpreise an, dazu eine geplante Preisänderung (Zement 500001, in 7 Tagen), eine Aktion (Bohrschrauber 100001, 14 Tage) und einen offenen Freigabeantrag (Gartenschlauch 400002 unter Einstand). Alles ist als DEMODATEN gekennzeichnet.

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
- **Integrationstests** (`tests/integration`): echte PostgreSQL-Datenbank. Prüfen Anlage, Bearbeitung, optimistische Sperre, Mandantentrennung, Rechte, Änderungshistorie, Lösch- und Änderungsschutz per Trigger, Suche, Import (Validierung, Dubletten, Idempotenz), Export und die REST-API inklusive Fehlercodes; ab Phase 2 zusätzlich Kalkulation, zeitgesteuerte Preise mit fester Uhr, Vier-Augen-Prinzip (auch per Datenbank-Constraint), idempotente Kassenübergabe, Druckaufträge und Etiketten-PDF; ab Phase 5 Kundenaufträge mit Reservierung, gleichzeitiger Bestätigung knapper Ware, Ausgabe und Fehlware über den Wareneingang, Sortimentsanalyse, Kunden- und Lieferantenretouren, Flächenmanagement, die Benutzerverwaltung mit Zwei-Faktor-Pflicht sowie die Kasse (Bons, Zahlungen, TSE-Simulation und -Ausfall, Auftragszahlung, Retourenerstattung, Tagesabschluss).
- **E2E-Tests** (`tests/e2e`): Anmeldung, Artikel anlegen, bearbeiten, suchen, Historie, Import-Assistent, responsive Darstellung, Preisantrag und Freigabe durch zwei Rollen, Etikettendruck mit Bestätigung, Wareneingang und Inventur, Bestellung mit Freigabe und Wareneingang gegen die Bestellung, Kundenauftrag mit Reservierung und Ausgabe, Retouren, Marktplan und Regalplanung, Benutzerverwaltung mit Zwei-Faktor-Einrichtung, automatisierte Barrierefreiheitsprüfung mit axe. Die Suite meldet sich mehrmals an; `playwright.config.ts` hebt dafür die Anmeldebegrenzung (auch für die Code-Prüfung) über `AUTH_SIGNIN_RATE_LIMIT` an (Standard sonst 10 je Minute). Für Administration und Marktleitung richtet das globale Setup TOTP-Schlüssel ein; der Login-Helfer berechnet die Codes.
- Die Test-Setups brechen ab, wenn der Datenbankname nicht „test“ enthält, damit keine Entwicklungsdaten gelöscht werden.

## Tatsächliche Ergebnisse Märkte und Lagerplätze (Stand 13.12.2026)

| Prüfung | Ergebnis |
|---|---|
| ESLint | ohne Befund |
| TypeScript | ohne Fehler |
| `next build` | erfolgreich |
| Unit- und Integrationstests | 361 bestanden in 46 Dateien (PostgreSQL 16), neu: Nummernserie (Buchstaben- und Zahlengänge, Grenzen, Höchstzahl), Markt ändern mit Protokoll, Deaktivierung mit Hinderungsgründen (Bestand, Kasse, offene Bestellungen und Aufträge, letzter aktiver Markt), Lager nicht in deaktiviertem Markt aktivierbar, Serie mit Vorschau und Überspringen vorhandener Plätze, Rechte |
| E2E (Playwright, Chromium, inkl. axe) | 48 bestanden, neu: Marktanschrift ändern, Lagerplätze in Serie mit Vorschau anlegen, Deaktivierung eines Lagers mit Bestand wird begründet abgelehnt |
| Migrationen | keine neuen |

## Tatsächliche Ergebnisse Konditionen und Boni (Stand 13.12.2026)

| Prüfung | Ergebnis |
|---|---|
| ESLint | ohne Befund |
| TypeScript | ohne Fehler |
| `next build` | erfolgreich |
| Unit- und Integrationstests | 355 bestanden in 44 Dateien (PostgreSQL 16), neu: Gültigkeit, Staffel- und Aktionspreis (günstigster gilt), Preiserhöhung als Kondition, nächste Staffel, Bonusstaffel mit Abstand und Zeitanteil, Preisfindung beim Bestellen nach Menge und Tag, Beenden ohne Rückwirkung, Dubletten, Rechte, Mandant, Schutz per Trigger, Bezugsvolumen aus Wareneingängen |
| E2E (Playwright, Chromium, inkl. axe) | 46 bestanden, neu: Konditionen und Bonusstand am Lieferanten, Staffelpreis anlegen (mit Fehlermeldung) und beenden |
| Migrationen | `prisma migrate deploy` erfolgreich (`supplier_conditions`) |

## Tatsächliche Ergebnisse Lieferantenbewertung (Stand 13.12.2026)

| Prüfung | Ergebnis |
|---|---|
| ESLint | ohne Befund |
| TypeScript | ohne Fehler |
| `next build` | erfolgreich |
| Unit- und Integrationstests | 344 bestanden in 42 Dateien (PostgreSQL 16), neu: Termintreue mit Verzug, Mengentreue (Unter-/Überlieferung, Falschlieferung, Zurückweisung), Qualität mit Mängelretouren, Rechnungstreue, Gewichtung bei fehlenden Kriterien, Notengrenzen, Monatsverlauf, Rangliste aus echten Belegen, vorläufige Bewertung, Zeitraum, Rechte, Mandantentrennung |
| E2E (Playwright, Chromium, inkl. axe) | 45 bestanden (Desktop und Tablet), neu: Rangliste mit Noten, Drill-down bis zur Bestellung, Bewertungskarte am Lieferanten |
| Migrationen | keine neuen (Bewertung wird aus vorhandenen Belegen berechnet) |

## Tatsächliche Ergebnisse Phase 4, Rechnungsprüfung (Stand 13.12.2026)

| Prüfung | Ergebnis |
|---|---|
| ESLint | ohne Befund |
| TypeScript | ohne Fehler |
| `next build` | erfolgreich |
| Unit- und Integrationstests | 334 bestanden in 40 Dateien (PostgreSQL 16), neu: Mengen-, Preis- und Bezugsprüfung, Toleranz aus Prozent und Betrag, Steuer je Satz, Rundungstoleranz der Summe, Vorbelegung aus Lieferung abzüglich Rücksendungen und Teilrechnungen, automatische Freigabe, Vier-Augen-Entscheidung, Beanstandung und Wiederbearbeitung, Doppelerfassung, gleichzeitiges Abschließen, Schutz per Trigger |
| E2E (Playwright, Chromium, inkl. axe) | 43 bestanden (Desktop und Tablet), neu: Marktleitung gibt eine Preisabweichung frei, Einkauf erfasst die Restrechnung mit Summenabgleich, Lager ohne Erfassung |
| Migrationen | `prisma migrate deploy` erfolgreich (`supplier_invoices`) |

## Tatsächliche Ergebnisse Phase 6, Kennzahlen und BI (Stand 13.12.2026)

| Prüfung | Ergebnis |
|---|---|
| ESLint | ohne Befund |
| TypeScript | ohne Fehler |
| `next build` | erfolgreich |
| Unit- und Integrationstests | 319 bestanden in 38 Dateien (PostgreSQL 16), neu: Formeln aller Kennzahlen, Summenabgleich zwischen Gesamtwert, Aufschlüsselungen, Belegen und Verlauf, Vorperiode, Filter nach Markt und Hauptwarengruppe, Rechte, Berliner Tagesgrenzen |
| E2E (Playwright, Chromium, inkl. axe) | 40 bestanden (Desktop und Tablet), neu: Kennzahlen mit Drill-down bis zum Bon, Warengruppenfilter, kein Zugriff für Lager; Kassentest ohne feste Bonnummern |

## Tatsächliche Ergebnisse Phase 1, Varianten und Bezüge (Stand 13.12.2026)

| Prüfung | Ergebnis |
|---|---|
| ESLint | ohne Befund |
| TypeScript | ohne Fehler |
| `next build` | erfolgreich |
| Unit- und Integrationstests | 302 bestanden in 36 Dateien (PostgreSQL 16), neu: Varianten mit Merkmalen, eine Ebene, ein Hauptartikel; Ersatzartikel ohne Doppel und Kreis; Alternativen in beide Richtungen; Vorschläge über die Ersatzkette; Hinweis an Kasse und Kundenauftrag; Historie beider Artikel |
| E2E (Playwright, Chromium, inkl. axe) | 37 bestanden (Desktop und Tablet), neu: Zubehör und Variante am Artikel pflegen, Anzeige bei der Variante |

## Tatsächliche Ergebnisse Phase 5, DSFinV-K-Export (Stand 13.12.2026)

| Prüfung | Ergebnis |
|---|---|
| ESLint | ohne Befund |
| TypeScript | ohne Fehler |
| `next build` | erfolgreich |
| Unit- und Integrationstests | 297 bestanden in 35 Dateien (PostgreSQL 16), neu: Tabellen und Typen aus der amtlichen index.xml, CSV-Format, Abbildung aller Belegarten, Summenabgleich (Geschäftsvorfälle, Bon- und Positionssteuer, Teilbeträge, Zahlarten, Barbestand), ZIP mit 20 Tabellen, Unternehmensdaten, Rechte, Filter nach Kasse und Tag, Wechselgeld und Kassendifferenz als signierte Vorgänge |
| E2E (Playwright, Chromium, inkl. axe) | 36 bestanden (Desktop und Tablet), neu: Marktleitung lädt den DSFinV-K-Export nach dem Tagesabschluss herunter |
| Migrationen | `prisma migrate deploy` erfolgreich (`pos_dsfinvk`) |

**Nicht geprüft:** Einlesen des Exports in ein Prüfprogramm der Finanzverwaltung (IDEA o. ä.).

## Tatsächliche Ergebnisse Phase 1, Benutzerverwaltung und MFA (Stand 11.12.2026)

| Prüfung | Ergebnis |
|---|---|
| ESLint | ohne Befund |
| TypeScript | ohne Fehler |
| `next build` | erfolgreich |
| Unit- und Integrationstests | 281 bestanden in 32 Dateien (PostgreSQL 16). Neu getestet: Anlegen mit Startpasswort (gehasht, Pflichtwechsel), Validierung, doppelte E-Mail, fremde Rollen und Benutzer unsichtbar, Rechte `admin.users`/`admin.manage`, Sperren beendet Sitzungen, Schutz vor Selbstsperre und Selbstentzug, letzter aktiver Administrator bleibt, Passwort- und MFA-Reset, MFA-Pflicht je Rolle (ADMIN per CHECK), Pflichtschritte im Sicherheitskontext, Anmeldung über Better Auth mit Zwei-Faktor-Umleitung und gesperrtem Konto, API-Sperre `ACCOUNT_SETUP_REQUIRED` |
| E2E (Playwright, Chromium, inkl. axe) | 35 bestanden (Desktop und Tablet). Neu: Administration legt Marktleitung an, Startpasswort-Wechsel, TOTP-Einrichtung mit QR-Code und Backup-Codes, Anmeldung mit falschem und richtigem Code, Sperren beendet die Sitzung; Verkauf ohne Administration. Alle Anmeldungen von Administration und Marktleitung laufen mit TOTP |
| Migrationen | `prisma migrate deploy` auf leerer Testdatenbank erfolgreich |

**Nicht geprüft:** Einrichtung mit einer echten Authenticator-App auf einem Telefon (der Test berechnet die Codes nach RFC 6238 selbst).

## Tatsächliche Ergebnisse Phase 5, Kasse (Stand 11.12.2026)

| Prüfung | Ergebnis |
|---|---|
| ESLint | ohne Befund |
| TypeScript | ohne Fehler |
| `next build` | erfolgreich |
| Unit- und Integrationstests | 272 bestanden in 31 Dateien (PostgreSQL 16), neu: Bonbeträge und Steuer je Satz, Zahlungsprüfung mit Rückgeld und Auszahlung, offener Auftragsbetrag inkl. Rückzahlung nach Storno, DSFinV-K-Prozessdaten, QR-Code, X-/Z-Bon-Summen, fiskaly-Adapter gegen nachgebildete API; Kassen und Schichten, Scannen per Barcode und Artikelnummer, Barzahlung mit Rückgeld und Verkaufsbuchung, idempotenter Abschluss, Unveränderlichkeit per Trigger, Abbruch mit TSE-Signatur, TSE-Ausfall beim Start und beim Abschluss, Auftragszahlung ohne Bestandsbuchung, doppelte Zahlung an zwei Kassen, einmalige Retourenerstattung (auch per Index), Einlage/Entnahme, Tagesabschluss mit Differenz, Rechte |
| E2E (Playwright, Chromium, inkl. axe) | 33 bestanden (Desktop und Tablet), neu: Kasse öffnen, scannen, bar mit Rückgeld bezahlen, Bonjournal, Tagesabschluss; Lager ohne Kassenzugriff |
| Migrationen | `prisma migrate deploy` auf leerer Testdatenbank erfolgreich, Demodaten mit Kasse K1 |

**Nicht geprüft:** fiskaly-Adapter gegen die echte Sandbox (kein Zugang), Druck auf einem echten Bondrucker.

## Tatsächliche Ergebnisse Phase 5, Flächenmanagement (Stand 11.12.2026)

| Prüfung | Ergebnis |
|---|---|
| ESLint | ohne Befund |
| TypeScript | ohne Fehler |
| `next build` | erfolgreich |
| Unit- und Integrationstests | 253 bestanden in 28 Dateien (PostgreSQL 16), neu: Kapazität, Reichweite, Facing-Vorschlag und -Hinweise, Bodenbelegung, Drehung, Überschneidung und Lage außerhalb der Grundfläche, Umsatz je Regalmeter; Regal anlegen mit doppelter Regalnummer, Platzierung nur auf vorhandenem Boden, keine Bodenreduzierung unter belegte Böden (auch per Trigger), ausgelistete Artikel, Löschen nur leerer Regale, Aufteilung des Absatzes nach Facings, Artikel ohne Regalplatz, Rechte |
| E2E (Playwright, Chromium, inkl. axe) | 31 bestanden (Desktop und Tablet), neu: Marktplan mit Hinweisen für den Verkauf ohne Planungsrechte, Facings erhöhen und Regal anlegen mit Platzierung durch die Marktleitung |
| Migrationen | `prisma migrate deploy` auf leerer Testdatenbank erfolgreich (E2E-Setup), Demodaten idempotent |

**Nicht geprüft:** Darstellung des Marktplans mit echten Grundrissen großer Märkte (mehrere hundert Regale).

## Tatsächliche Ergebnisse Phase 5, Retouren (Stand 11.12.2026)

| Prüfung | Ergebnis |
|---|---|
| ESLint | ohne Befund |
| TypeScript | ohne Fehler |
| `next build` | erfolgreich |
| Unit-Tests | 134 bestanden, neu: zurücknehmbare Menge, Rundung und Summe, bereits zurückgegebene Mengen je Bezugsposition, Bestandsart je Zustand und Vorschlag je Grund, Rechte der Retouren |
| Integrationstests | 114 bestanden (PostgreSQL 16), neu: Kundenretoure aus Auftrag mit Preis nach Rabatt, Mengengrenze inkl. offener Entwürfe, Einbuchung je Zustand, idempotentes Buchen, Unveränderlichkeit per Trigger, kein Storno über das Bestandsbuch; Laufkundschaft mit Regalpreis; Lieferantenretoure aus Wareneingang mit Bestandsart nach Grund, Ausbuchung nur aus vorhandenem Bestand, Gutschrift mit Abweichung, Sperre des Wareneingang-Stornos, offene und überfällige Gutschriften; Belege als PDF |
| E2E (Playwright, Chromium, inkl. axe) | 29 bestanden (Desktop und Tablet), neu: Kundenretoure durch den Verkauf anlegen und buchen, Gutschrift durch den Einkauf, kein Zugriff für die Stammdatenpflege |
| Migrationen | `prisma migrate deploy` auf leerer Testdatenbank erfolgreich (E2E-Setup), Demodaten zweimal hintereinander eingespielt (idempotent) |

**Nicht geprüft:** Druckbild der Retourenbelege auf echten Druckern.

## Tatsächliche Ergebnisse Phase 5, Sortimentsanalyse (Stand 11.12.2026)

| Prüfung | Ergebnis |
|---|---|
| ESLint | ohne Befund |
| TypeScript | ohne Fehler |
| `next build` | erfolgreich |
| Unit-Tests | 129 bestanden, neu: ABC mit Grenzüberschreitung und ohne Umsatz, XYZ über den Variationskoeffizienten, kurze Historie, Perioden, Reichweite, Langsamdreher, Rechte der Sortimentssteuerung |
| Integrationstests | 110 bestanden (PostgreSQL 16), neu: Klassifizierung aus rückdatierten Verkäufen mit Kundenretoure und Storno, Bewertung zum EK ohne Verkaufspreis, Langsamdreher nach Kapital, Filter und CSV, offene XYZ-Klasse bei kurzer Historie, Übernahme nur mit Recht, je Artikel protokolliert und wiederholbar, unveränderliches Protokoll, geprüfte und protokollierte Vorgaben |
| E2E (Playwright, Chromium, inkl. axe) | 26 bestanden (Desktop und Tablet), neu: Analyse lesend für die Stammdatenpflege, Matrixfilter, Langsamdreher und Übernahme durch den Einkauf, Prüfung der Vorgaben |
| Migrationen | `prisma migrate deploy` auf leerer Testdatenbank erfolgreich (E2E-Setup), Demodaten zweimal hintereinander eingespielt (idempotent) |

**Nicht geprüft:** Laufzeit der Analyse bei mehreren zehntausend Artikeln.

## Tatsächliche Ergebnisse Phase 5, Kundenaufträge (Stand 10.12.2026)

| Prüfung | Ergebnis |
|---|---|
| ESLint | ohne Befund |
| TypeScript | ohne Fehler |
| `next build` | erfolgreich |
| Unit-Tests | 122 bestanden, neu: Positionssumme mit Rabatt und Rundung, Netto/MwSt je Steuersatz, Fehl- und Bestellmengen, Auftragsstatus aus Ausgabe und Reservierung, Verteilung auf Lagerplätze, Verbrauch von Reservierungen, Positionshinweise, Rechte des Verkaufs |
| Integrationstests | 106 bestanden (PostgreSQL 16), neu: Kundenpflege mit Versionsprüfung und Deaktivierungssperre, Angebot mit Regalpreis, Rabatt und Summen, Positionsschutz nach Bestätigung (Trigger), Reservierung aus dem größten freien Bestand, Teil- und Restausgabe mit idempotenter Buchung, Öffnen und Storno mit Auflösung, keine Überreservierung bei vier gleichzeitigen Bestätigungen, Fehlware bestellen, Reservierung beim Wareneingang und Auflösung beim Storno, Kundenbestellungen nicht im Zulauf des Bestellvorschlags |
| E2E (Playwright, Chromium, inkl. axe) | 23 bestanden (Desktop und Tablet), neu: Aufträge, Angebot und Kundenstamm ansehen, Auftrag anlegen, bestätigen und reservieren, Ware durch das Lager ausgeben. Lokal mit dem vorinstallierten Chromium statt Google Chrome ausgeführt (eigene Konfiguration mit `executablePath`, nicht eingecheckt). |
| Migrationen | `prisma migrate deploy` auf leerer Testdatenbank erfolgreich (E2E-Setup), Demodaten zweimal hintereinander eingespielt (idempotent) |

**Nicht geprüft in Phase 5:** Druckbild von Angebot, Auftragsbestätigung und Abholschein auf echten Druckern, Lasttest mit vielen gleichzeitigen Ausgaben, Safari/Firefox.

## Tatsächliche Ergebnisse Phase 4 (Stand 10.12.2026)

| Prüfung | Ergebnis |
|---|---|
| ESLint | ohne Befund |
| TypeScript | ohne Fehler |
| `next build` | erfolgreich |
| Unit-Tests | 112 bestanden, neu: Bestellpunktverfahren, Rundung auf Mindestmenge/VE/Nachkommastellen, Positionshinweise, Trennung Bestellung/Freigabe in der Rechte-Matrix |
| Integrationstests | 96 bestanden (PostgreSQL 16), neu: Lieferantenpflege mit Versionsprüfung und Deaktivierungssperre, Bestellworkflow mit automatischer und Vier-Augen-Freigabe (auch per Datenbank-Constraint), Statusprüfung per Trigger, Einkaufseinheiten, Bestellvorschlag mit Zulauf und Absatz, Schutz gegen doppelte Übernahme, Wareneingang gegen Bestellung mit Teillieferung und Storno |
| E2E (Playwright, Chrome, inkl. axe) | 20 bestanden (Desktop und Tablet), neu: Bestellvorschlag und Lieferanten, Bestellung anlegen und übermitteln, Freigabe durch die Marktleitung, Teillieferung gegen die Bestellung buchen |
| Migrationen | `prisma migrate deploy` auf leerer Datenbank erfolgreich, Demodaten zweimal hintereinander eingespielt (idempotent) |

**Nicht geprüft in Phase 4:** Lasttest des Bestellvorschlags mit großem Sortiment (berechnet derzeit alle aktiven Artikel bei jedem Aufruf), Druckbild des Bestellscheins auf echten Druckern, Safari/Firefox.

## Tatsächliche Ergebnisse Phase 3 (Stand 08.12.2026)

| Prüfung | Ergebnis |
|---|---|
| ESLint | ohne Befund |
| TypeScript | ohne Fehler |
| `next build` | erfolgreich |
| Unit-Tests | 95 bestanden |
| Integrationstests | 89 bestanden (PostgreSQL 16), u. a. Idempotenz sequentiell und parallel, 20 gleichzeitige Buchungen ohne verlorene Updates, Regel „Sperren“ exakt bis 0, Unveränderlichkeit per Trigger, Storno, Reservierungsablauf, Wareneingang mit Differenzen und Etiketten, Inventur mit Blindzählung, Sperre, Nachzählung und Vier-Augen-Prinzip |
| E2E (Playwright, Chrome, inkl. axe) | 16 bestanden (Desktop und Tablet), neu: Wareneingang per Scan buchen, blinde Teilinventur zählen und buchen |
| Migrationen | `prisma migrate deploy` auf leerer Datenbank erfolgreich, Demodaten zweimal hintereinander eingespielt (idempotent) |

**Nicht geprüft in Phase 3:** echte Handscanner (nur Tastatureingabe mit Enter geprüft), Lasttests mit großen Inventuren, Docker-Image, Safari/Firefox.

## Tatsächliche Ergebnisse Phase 2 (Stand 08.12.2026)

| Prüfung | Ergebnis |
|---|---|
| ESLint | ohne Befund |
| TypeScript | ohne Fehler |
| `next build` | erfolgreich |
| Unit-Tests | 81 bestanden |
| Integrationstests | 68 bestanden (PostgreSQL 16) |
| E2E (Playwright, Chrome, inkl. axe) | 11 bestanden (Desktop und Tablet) |
| Migrationen | `prisma migrate deploy` auf der Testdatenbank erfolgreich |

**Nicht geprüft in Phase 2:** Docker-Image, echte Drucker und Etikettenpapier (nur PDF-Ausgabe geprüft), Lasttests, Safari/Firefox.

## Ergebnisse Phase 0/1 (Stand 08.12.2026)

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
