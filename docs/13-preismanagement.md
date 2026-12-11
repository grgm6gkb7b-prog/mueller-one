# Preismanagement, Freigaben und Label Studio (Phase 2)

Dieses Dokument beschreibt, was in Phase 2 umgesetzt und getestet ist. Rechtliche Konformität (z. B.
Preisangabenverordnung, KassenSichV, GoBD) wird **nicht** behauptet; die Umsetzung muss fachlich und rechtlich
geprüft werden.

## Überblick

| Bereich | Oberfläche | Code |
| --- | --- | --- |
| Preisübersicht mit Filtern (negative Marge, ohne EK, ohne Preis, unter Ziel, geplante Änderungen, Aktionen) | `/pricing` | `src/modules/pricing/list.ts` |
| Preisdetail: Kalkulation, Kalkulator, Preishistorie, Zurückziehen | `/pricing/{id}` | `src/modules/pricing/service.ts` |
| Vier-Augen-Freigaben | `/pricing/approvals` | `service.ts` (`listApprovals`, `decideApproval`) |
| Preisregeln, Kassenübergabe (Test-CSV) | `/pricing/settings` | `service.ts`, `pos.ts` |
| Druckwarteschlange, Druckaufträge, Vorlagen | `/labels`, `/labels/jobs/{id}`, `/labels/templates/…` | `src/modules/labels/*` |
| Zeitsteuerung | Hintergrundprozess | `src/modules/pricing/scheduler.ts`, `src/instrumentation.ts` |

## Kalkulation

Alle Beträge werden mit `decimal.js` gerechnet (nie Gleitkomma) und als `NUMERIC(14,4)` gespeichert. Die
Funktionen in `src/modules/pricing/calc.ts` sind rein und laufen identisch im Server und im Kalkulator im Browser.

| Begriff | Formel |
| --- | --- |
| Netto-EK | Listen-EK − Sofortrabatt % |
| Einstandspreis | Netto-EK + Bezugskosten (absolut + % vom Netto-EK) |
| Netto-Netto-Einstand | Einstandspreis − nachgelagerte Konditionen % vom Netto-EK (nur informativ) |
| Netto-VK | Brutto-VK ÷ (1 + Steuersatz) |
| Rohertrag | Netto-VK − Einstandspreis |
| **Handelsspanne** | Rohertrag ÷ **Netto-VK** × 100 |
| **Kalkulationsaufschlag** | Rohertrag ÷ **Einstandspreis** × 100 |
| VK aus Spanne | Einstand ÷ (1 − Spanne) |
| VK aus Aufschlag | Einstand × (1 + Aufschlag) |
| Umrechnung | Aufschlag = Spanne ÷ (100 − Spanne) × 100; Spanne = Aufschlag ÷ (100 + Aufschlag) × 100 |
| Preisvorschlag | VK aus Zielspanne, brutto, nach Preisregel gerundet |
| Preisuntergrenze | VK aus Mindestspanne, brutto, auf den Cent aufgerundet |
| Grundpreis | Brutto-VK ÷ Füllmenge (je 1 kg / l / m / m² / m³), kaufmännisch auf Cent |

Beispiel (Unit-Test): Einstand 10,00 €, Netto-VK 12,50 € → Rohertrag 2,50 €, Spanne 20 %, Aufschlag 25 %.

Rundungsregeln: auf den Cent, auf ,x9 oder auf ,99 – Schwellenpreise werden immer **aufwärts** gerundet, damit
die Rundung die Marge nie verschlechtert.

Grundlage ist der bevorzugte Lieferant. Listen-EK und absolute Bezugskosten gelten **je Basiseinheit** des Artikels
(Annahme A13). Abweichende Zielspanne, Mindestspanne, Rundungsregel und Grundpreisangabe können je Artikel gepflegt
werden; sonst gelten die Vorgaben aus den Preisregeln.

## Preise und Preishistorie

* Jeder Preis ist ein unveränderlicher Datensatz in `price_history` (Normalpreis oder Aktionspreis, je Preisliste).
  Ein Datenbank-Trigger verhindert Löschen und inhaltliche Änderungen; nur Statusübergänge
  (beantragt → freigegeben/abgelehnt/zurückgezogen, freigegeben → zurückgezogen solange noch nicht gültig) und
  das einmalige Setzen der Zeitstempel sind erlaubt.
* Preislisten: eine zentrale Liste und je Markt eine Marktliste. Vorrang zu einem Zeitpunkt:
  Markt-Aktion > zentrale Aktion > Markt-Normalpreis > zentraler Normalpreis. Innerhalb einer Stufe gewinnt der
  zuletzt wirksam gewordene Preis.
* `gültig ab` wird nie rückwirkend: wirksam ist ein Preis ab `max(gültig ab, Freigabezeitpunkt)`.
* Aktionspreise brauchen ein Ende (`gültig bis`, ausschließlich). Danach gilt automatisch wieder der Normalpreis.
* Welcher Preis gilt, wird bei jeder Abfrage aus der Historie berechnet (`src/modules/pricing/resolve.ts`). Die
  Preise stimmen damit auch dann, wenn der Hintergrundprozess kurz ausfällt.

## Prüfungen und Vier-Augen-Prinzip

| Code | Bedeutung | Freigabe nötig |
| --- | --- | --- |
| `NO_COST` | Kein Einkaufspreis hinterlegt | ja |
| `NEGATIVE_MARGIN` | Verkaufspreis unter Einstand | ja |
| `BELOW_FLOOR` | Unter der Preisuntergrenze (Mindestspanne) | ja |
| `LARGE_CHANGE` | Änderung ≥ Schwelle gegenüber dem bisher gültigen Normalpreis (nicht bei Aktionen) | ja |
| `ALWAYS_APPROVAL` | Einstellung „jede Preisänderung freigeben“ | ja |
| `BELOW_TARGET` | Unter der Zielspanne | nein, nur Hinweis |

Vorläufige Vorgaben (offene Entscheidung E6, jederzeit unter *Preisregeln* änderbar und protokolliert):
Schwelle **10 %**, Zielspanne **35 %**, Mindestspanne **10 %**, Rundung **auf ,x9**, automatische Druckaufträge
**an**.

Antragsteller und Freigebender müssen verschiedene Personen sein. Das prüft der Dienst **und** eine
CHECK-Constraint in der Datenbank. Ablehnungen brauchen eine Begründung. Freigeben dürfen Rollen mit
`price.approve` (Marktleitung, Administration). Alle Entscheidungen stehen im Audit Log.

## Zeitsteuerung und Kassenübergabe

Der Hintergrundprozess (`runPriceScheduler`, Intervall `PRICE_SCHEDULER_INTERVAL_SECONDS`, Standard 60 s) markiert
gültig gewordene und beendete Preise und legt je Ereignis genau einen Übergabe-Eintrag `POS_PRICE_UPDATE` an
(Idempotenzschlüssel `price:<id>:start|end`). Mehrfache oder parallele Läufe erzeugen keine Doppelungen.

Entschieden (E1, 11.12.2026): MÜLLER ONE hat eine eigene Kasse ([20-kasse.md](20-kasse.md)), die den gültigen
Preis direkt aus der Preisliste des Marktes liest (Marktliste vor zentraler Liste). Für Fremdsysteme bleibt der
**Test-Adapter**: Unter *Preisregeln* lassen sich offene Änderungen als CSV (Semikolon, UTF-8 mit BOM) exportieren.
Jeder Eintrag wird genau einmal exportiert (`FOR UPDATE SKIP LOCKED`), frühere Exporte können erneut
heruntergeladen werden.

## Label Studio

* **Vorlagen**: Formate A4 3 × 8, A4 2 × 5, Rolle 60 × 40 mm, A6-Schild oder eigene Maße. Inhalte einzeln
  schaltbar: Bezeichnung, Preis, Grundpreis, Einheit, Artikelnummer, Barcode (EAN-13/EAN-8), QR-Code (wenn kein
  EAN), Aktionskennzeichen, Logo (PNG/JPEG ≤ 200 KB), Aktionszeitraum. Jede gespeicherte Änderung erzeugt eine neue,
  unveränderliche Version; Druckaufträge behalten ihre Version.
* **Vorschau = Druck**: Eine gemeinsame Layout-Funktion (`layoutLabel`) berechnet alle Positionen in Millimetern;
  daraus entstehen sowohl die SVG-Vorschau als auch das PDF (PDFKit).
* **Druckaufträge**: manuell (Artikel per Suche/Scanner oder ganze Warengruppe) oder automatisch bei jeder
  freigegebenen Preisänderung. Automatische Aufträge werden je Preisliste und Gültigkeitstag gesammelt (höchstens
  ein offener Auftrag je Tag, per Unique-Index abgesichert); auch das Aktionsende erzeugt Etiketten mit dem dann
  gültigen Normalpreis. Der Etiketteninhalt wird beim Anlegen festgehalten.
* **Ablauf**: Offen → Gedruckt (PDF, Nachdruck möglich) → Ausgezeichnet (Bestätigung, dass die Schilder am Regal
  hängen). Überfällige Aufträge (Preis gilt schon, Schilder nicht bestätigt) werden rot markiert. Stornieren ist
  möglich; Aufträge werden nie gelöscht.
* **Elektronische Preisschilder (ESL)**: nur vorbereitet. `src/modules/labels/output.ts` beschreibt den Vertrag
  eines künftigen Adapters. Es gibt keine Anbindung; das System ist offen (E11).

## REST-API

Alle Endpunkte stehen in der OpenAPI-Beschreibung (`/api/v1/openapi.json`, Version 0.2.0):
`/api/v1/pricing/…` (Übersicht, Detail, Vorschau, Preisantrag, Zurückziehen, Freigaben, Einstellungen,
Zeitsteuerung, Kassenexport) und `/api/v1/labels/…` (Vorlagen, Vorschau-PDF, Druckaufträge, Positionen, PDF,
Bestätigen/Stornieren).

## Tests

* Unit: Kalkulation (Spanne/Aufschlag, Rundung, Grundpreis, Untergrenze), Preisauflösung, EAN-Kodierung.
* Integration (PostgreSQL): Vier-Augen-Prinzip inkl. Datenbank-Constraint, zeitgesteuerte Aktivierung mit fester
  Uhr, kein rückwirkender Preis, Aktionsende, idempotente Zeitsteuerung, einmaliger Kassenexport,
  Unveränderlichkeit der Historie, Druckaufträge, PDF-Erzeugung, Vorlagenversionen.
* E2E (Playwright): Preisantrag durch Einkauf, Freigabe durch Marktleitung, Druckauftrag mit Scanner-Suche,
  PDF-Download und Bestätigung, Barrierefreiheitsprüfung (axe).
