# DSFinV-K-Export

Stand 13.12.2026. Gehört zu Phase 5 (Kasse, Entscheidung E1).

## Zweck

Bei einer Betriebsprüfung oder Kassennachschau verlangt das Finanzamt die Kassendaten in der *Digitalen
Schnittstelle der Finanzverwaltung für Kassensysteme* (DSFinV-K). MÜLLER ONE erzeugt dafür ein ZIP-Archiv,
das unverändert übergeben wird (z. B. auf einem USB-Stick).

- **Version:** DSFinV-K 2.4 (gültig seit 2023). Version 3.0 ist veröffentlicht und wird 2029 Pflicht; die
  Umstellung ist im Backlog vorgemerkt.
- **Inhalt:** 20 CSV-Dateien, die amtliche Beschreibung `index.xml` und `gdpdu-01-09-2004.dtd`.
- **Umfang:** alle **abgeschlossenen** Tagesabschlüsse, deren Abschluss im gewählten Zeitraum liegt
  (Ortszeit Berlin), wahlweise einer Kasse. Offene Schichten werden nicht exportiert.

## Bedienung

*Kasse → DSFinV-K* (`/pos/export`):

1. **Unternehmensdaten** prüfen: Firmenname, Anschrift, Steuernummer und/oder USt-IdNr. Ohne Anschrift und
   eine der beiden Nummern ist kein Export möglich. Ändern dürfen nur Administration und Marktleitung
   (`pos.manage`); jede Änderung wird protokolliert.
2. Zeitraum und Kasse wählen. Die Seite zeigt, wie viele Tagesabschlüsse und Bons im Zeitraum liegen.
3. **ZIP herunterladen.** Jeder Export wird im Änderungsprotokoll festgehalten (wer, wann, Zeitraum, Umfang).

Sind Bons mit der **TSE-Simulation** signiert, warnt die Seite: solche Trainingsbelege sind keine gültigen
Belege, der Export eignet sich dann nur zum Testen.

REST: `GET /api/v1/pos/exports/dsfinvk?from=JJJJ-MM-TT&to=JJJJ-MM-TT[&registerId=]` liefert das ZIP,
`…/preview` die Zahlen vorab, `GET/PATCH /api/v1/pos/company` die Unternehmensdaten (OpenAPI 0.11.0).
Recht: `pos.export` (Administration, Marktleitung).

## Format

Laut `index.xml`: UTF-8, Spaltentrenner `;`, Satzende CRLF, Text in `"…"` (innere `"` verdoppelt),
Dezimalkomma ohne Tausenderpunkt, Nachkommastellen je Spalte wie beschrieben (0, 2, 3 oder 5), Kopfzeile in
Zeile 1. Spalten, Reihenfolge, Typen und Längen liest das Programm direkt aus der mitgelieferten amtlichen
`index.xml`; ein Unit-Test sichert das ab. Texte, die länger sind als erlaubt, werden gekürzt.

## Abbildung

| DSFinV-K | MÜLLER ONE |
| --- | --- |
| Kassenabschluss (`Z_KASSE_ID`, `Z_NR`, `Z_ERSTELLUNG`) | Tagesabschluss: Kassennummer (z. B. `K1`), Z-Nummer, Abschlusszeit |
| `BON_ID` / `BON_NR` | Bonnummer `K1-000123` / laufende Nummer 123 |
| `KASSE_SERIENNR` | Seriennummer des TSE-Clients (sonst die TSE-Client-ID der Kasse) |
| Umsatzsteuerschlüssel | 19 % → 1, 7 % → 2, 10,7 % → 3, 5,5 % → 4, 0 % → 6, nicht steuerbare Geldbewegungen → 5, historisch 16 % → 11, 5 % → 12 |
| `BON_TYP` | Verkauf `Beleg`, abgebrochener Bon `AVBelegabbruch`, Einlage/Entnahme/Wechselgeld `AVTransfer`, Kassendifferenz `AVSonstiger` |
| `GV_TYP` | Artikel, Zahlung auf Kundenauftrag und Erstattung einer Retoure `Umsatz` (GV_NAME *Artikel*, *Kundenauftrag*, *Retoure*); Einlage/Entnahme `Geldtransit`; Wechselgeld `Anfangsbestand`; Kassendifferenz `DifferenzSollIst` |
| Zahlarten | Bar `Bar`, Karte `Unbar` (Name „Karte“), nur Euro |
| `references.csv` | Kundenauftrags- bzw. Retourennummer als `ExterneSonstige` |
| `itemamounts.csv` | `base_amount` (Menge × Preis) und bei Rabatt eine `discount`-Zeile |
| TSE | `TSE_ZEITFORMAT` `unixTime`, Prozessdaten und Signatur wie auf dem Bon; bei Ausfall bleibt `TSE_ID` leer und `TSE_TA_FEHLER` nennt den Grund |

**Neu dafür:** Wechselgeld beim Öffnen und die Kassendifferenz beim Tagesabschluss sind jetzt eigene,
TSE-signierte Vorgänge (Bonnummer, Zahlung bar). Dadurch ergibt die Summe der Barzahlungen den gezählten
Bestand (`cash_per_currency.csv`). Folge: Die erste Bonnummer nach dem Öffnen ist `K1-000002`, wenn
Wechselgeld eingelegt wurde. Soll-Bestand und Z-Bon rechnen unverändert.

**Summen gehen auf** (Unit- und Integrationstest): Geschäftsvorfälle = Bon-Steuersummen = Positions-Steuersummen;
je Bon und Steuersatz ergeben die Positionen genau den gedruckten Bon (die Rundungsdifferenz beim Netto trägt die
letzte Position des Steuersatzes); Teilbeträge ergeben die Position; Zahlarten = Zahlungen je Bon = Bonumsätze;
Barbestand = gezähltes Bargeld.

## Annahmen und Lücken (mit der Steuerberatung klären, E10)

- **Kundenaufträge:** Die Zahlung an der Kasse wird als `Umsatz` zum Steuersatz der Auftragspositionen
  gemeldet (so steht sie auch auf dem Bon). Ob Anzahlungen getrennt als `Anzahlungseinstellung` und
  `Anzahlungsaufloesung` geführt werden müssen, hängt von der Rechnungsstellung ab und ist offen.
- **Abgebrochene Bons:** Positionen und TSE-Daten sind enthalten, Umsatz 0, kein Eintrag in den
  Geschäftsvorfällen.
- **TSE-Zertifikate:** `TSE_ZERTIFIKAT_I/II` bleiben leer, weil MÜLLER ONE die Zertifikate noch nicht von
  fiskaly abruft. Für den Echtbetrieb ergänzen.
- **Keine Agenturumsätze, keine Unterpositionen, keine Abrechnungskreise:** `pa.csv`, `subitems.csv`,
  `allocation_groups.csv` und `slaves.csv` enthalten nur die Kopfzeile.
- **Bediener:** `BEDIENER_ID` ist die Benutzer-ID, `BEDIENER_NAME` der Anzeigename.
- Der Export wurde nicht mit einem Prüfprogramm der Finanzverwaltung (z. B. IDEA) eingelesen.

## Dateien

`src/modules/pos/dsfinvk/` – `assets.ts` (amtliche index.xml und DTD), `format.ts` (Tabellen und CSV),
`build.ts` (Abbildung, reine Funktion), `service.ts` (Laden, ZIP, Unternehmensdaten, Protokoll).
Migration `pos_dsfinvk` (Belegarten Wechselgeld und Kassendifferenz, Unternehmensdaten an der Organisation).
