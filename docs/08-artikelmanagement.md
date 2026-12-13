# Artikelmanagement (Product Intelligence) – erste vertikale Funktion

## Umfang

| Funktion | Oberfläche | API | Getestet |
| --- | --- | --- | --- |
| Artikel anlegen | `/products/new` | `POST /api/v1/products` | Integration, E2E |
| Artikel bearbeiten (optimistische Sperre) | `/products/{id}/edit` | `PUT /api/v1/products/{id}` | Integration, E2E |
| Artikel anzeigen inkl. Lieferanten und Datenqualität | `/products/{id}` | `GET /api/v1/products/{id}` | Integration, E2E |
| Suchen, filtern, sortieren, paginieren, Barcode-Scan | `/products`, globale Suche, Befehlspalette | `GET /api/v1/products` | Integration, E2E |
| Änderungshistorie | Reiter „Änderungshistorie“ | `GET /api/v1/products/{id}/history` | Integration, E2E |
| Import CSV/XLSX mit Testimport | `/products/import` | `POST /api/v1/imports`, `…/validate`, `…/commit` | Unit, Integration, E2E |
| Export CSV/XLSX | Schaltflächen in der Liste | `GET /api/v1/products/export` | Integration |
| Data Quality Score | Liste, Detail, Formular (Vorschau), Control Center | – | Unit, Integration |

## Stammdatenfelder

Implementiert: interne ID (UUID), interne Artikelnummer, GTIN/EAN (Haupt-Barcode mit Prüfziffernkontrolle), weitere
Barcodes, Herstellerartikelnummer, Lieferantenartikelnummer (je Lieferant), Bezeichnung, Kurz- und Langbeschreibung,
Marke, Hersteller, Warengruppe/Unterwarengruppe (beliebig tiefe Hierarchie), Steuerschlüssel, Basis-, Verkaufs- und
Einkaufseinheit mit Umrechnungsfaktor, Verpackungseinheit, Seriennummernpflicht, Pfandkennzeichen und -betrag,
Sortimentsstatus, Sortimentsart, Saisonkennzeichen, Mindest-, Sicherheits- und Zielbestand, Lagerplatz,
Wiederbeschaffungszeit, ABC-/XYZ-Klasse (manuell), mehrere Lieferanten mit Listen-EK, Mindestbestellmenge und
Lieferzeit, Erstellungs- und Änderungsdatum, Änderungshistorie.

Im Datenmodell angelegt, Oberfläche folgt: Produktbilder und Dokumente
(z. B. Sicherheitsdatenblätter).

## Varianten und Bezüge

Reiter *Varianten und Bezüge* am Artikel (Pflege mit `product.update`, Anzeige mit `product.read`),
REST unter `/api/v1/products/{id}/links`, `…/variants`, `…/relations` (OpenAPI 0.12.0).

- **Varianten:** Jede Variante ist ein eigener Artikel (eigene Nummer, Bestand, Preis) und wird einem
  Hauptartikel mit Merkmalen zugeordnet, z. B. „Farbe: Anthrazit; Länge: 2,5 m“ (höchstens 10 Merkmale).
  Eine Ebene: Ein Hauptartikel ist keine Variante, eine Variante hat keine Varianten, jeder Artikel gehört
  höchstens einem Hauptartikel. Die Variante zeigt Hauptartikel und Geschwister.
- **Ersatzartikel (Nachfolger):** höchstens einer je Artikel, Kreise werden abgelehnt. Beim Nachfolger
  steht „Ersatz für“.
- **Alternativartikel:** gelten in beide Richtungen und werden bei beiden Artikeln angezeigt.
- **Zubehör:** gilt in eine Richtung (Bohrschrauber → Bit-Set); beim Zubehör steht „Zubehör zu“.
- **Vorschläge:** Ist ein Artikel gesperrt, ausgelistet oder auslaufend, zeigt die Artikelseite den ersten
  verkaufbaren Nachfolger der Ersatzkette und verkaufbare Alternativen. Kasse und Kundenauftrag nennen
  dieselben Vorschläge in der Fehlermeldung, wenn der Artikel nicht verkauft werden kann.
- Jede Änderung steht in der Änderungshistorie beider Artikel.

## Validierung

Harte Regeln (Speichern wird abgelehnt, Meldung am Feld):

- Artikelnummer: Pflicht, max. 40 Zeichen, nur `A–Z a–z 0–9 . _ - /`, je Organisation eindeutig
- Bezeichnung: Pflicht, 2–120 Zeichen
- GTIN: 8/12/13/14 Ziffern mit gültiger GS1-Prüfziffer; Leerzeichen/Bindestriche werden entfernt
- Barcodes je Organisation eindeutig; Haupt-GTIN nicht zusätzlich als weiterer Barcode
- Zahlen: deutsches Komma erlaubt, Mengen max. 3, Preise max. 4 Nachkommastellen, keine negativen Werte
- Einkaufseinheit ≠ Basiseinheit erfordert einen Umrechnungsfaktor > 0
- Pfandbetrag nur bei pfandpflichtigen Artikeln
- Referenzen (Warengruppe, Steuer, Einheiten, Lieferanten) müssen zur eigenen Organisation gehören
- Neue Artikel nur mit Status „In Anlage“ oder „Aktiv“; Statuswechsel erfordert das Recht `product.status`
- Je Lieferant eine Zuordnung, höchstens ein Hauptlieferant

## Data Quality Score

Score = 100 − Summe der Gewichte gefundener Probleme (Minimum 0). Der Score wird bei jedem Speichern serverseitig
berechnet und gespeichert (filter- und sortierbar). Stufen: gut ≥ 85, mittel 60–84, mangelhaft < 60.

| Code | Art | Gewicht | Regel |
| --- | --- | --: | --- |
| MISSING_GTIN | fehlt | 15 | keine GTIN |
| MISSING_CATEGORY | fehlt | 15 | keine Warengruppe |
| MISSING_TAX_CODE | fehlt | 15 | kein Steuerschlüssel |
| MISSING_SUPPLIER | fehlt | 10 | kein Lieferant |
| MISSING_PURCHASE_PRICE | fehlt | 5 | Hauptlieferant ohne Listen-EK |
| MISSING_SHORT_DESCRIPTION / MISSING_LONG_DESCRIPTION | fehlt | je 5 | Beschreibung fehlt |
| MISSING_BRAND_OR_MANUFACTURER | fehlt | 5 | weder Marke noch Hersteller |
| MISSING_MANUFACTURER_ARTICLE_NUMBER | fehlt | 5 | Herstellerartikelnummer fehlt |
| MISSING_STOCK_PARAMETERS | fehlt | 5 | Mindest- oder Zielbestand fehlt (nicht bei Sonderbeschaffung) |
| MISSING_REPLENISHMENT_DAYS | fehlt | 5 | Wiederbeschaffungszeit fehlt |
| INVALID_ADDITIONAL_BARCODE | ungültig | 5 | weiterer Barcode mit GTIN-Länge, aber falscher Prüfziffer |
| MIN_STOCK_ABOVE_TARGET | widersprüchlich | 5 | Mindestbestand > Zielbestand |
| SAFETY_STOCK_ABOVE_TARGET | widersprüchlich | 5 | Sicherheitsbestand > Zielbestand |
| SEASONAL_WITHOUT_SEASON | widersprüchlich | 5 | Saisonsortiment ohne Saisonkennzeichen |
| ACTIVE_WITHOUT_SALES_BASICS | widersprüchlich | 5 | aktiv ohne Steuerschlüssel oder Warengruppe |

## Änderungshistorie

Jede Anlage und Änderung schreibt in derselben Transaktion einen Eintrag in `audit_logs`: Aktion (Angelegt, Geändert,
Status geändert, per Import angelegt/geändert), Benutzer, Zeitpunkt, Importvorgang und feldweise Vorher-/Nachher-Werte
(Referenzen als lesbare Bezeichnungen). Unveränderte Speichervorgänge erzeugen keinen Eintrag und keine neue Version.
Die Tabelle ist per Trigger gegen Änderung und Löschung geschützt.

## Import (Migration Wizard, erste Ausbaustufe)

1. **Hochladen** (CSV mit `;`/`,`/Tab, UTF-8 oder Windows-1252; XLSX erstes Blatt; max. 10 MB/10.000 Zeilen).
   Die Datei wird zeilenweise in `import_batch_rows` abgelegt; ihr SHA-256 erkennt bereits importierte Dateien.
2. **Spalten zuordnen** – automatische Vorschläge für typische deutsche Überschriften, frei änderbar.
3. **Testimport** – vollständige Prüfung ohne Schreibzugriff auf den Artikelstamm: Neu / Änderung / Übersprungen /
   Fehler je Zeile mit Begründung (auch Dubletten innerhalb der Datei und Barcode-Konflikte).
4. **Übernehmen** – atomarer Statuswechsel verhindert Doppelübernahmen (getestet mit gleichzeitigen Aufrufen),
   erneute Prüfung direkt vor dem Schreiben, alle gültigen Zeilen in einer Transaktion, Fehlerzeilen werden
   protokolliert und nicht übernommen.

Referenzen werden über fachliche Codes importiert (Warengruppennummer, Steuerschlüssel, Einheitenkürzel,
Lieferantennummer). Leere Zellen überschreiben keine vorhandenen Werte. Vorlage: `public/vorlagen/artikel-import-vorlage.csv`.

## Export

CSV (Semikolon, UTF-8 mit BOM für Excel, Schutz vor Formel-Injection) und XLSX (GTIN/Artikelnummer als Text) der
aktuell gefilterten Liste, max. 50.000 Zeilen.
