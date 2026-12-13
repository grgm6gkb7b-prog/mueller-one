# Kennzahlen und Business Intelligence

Stand 13.12.2026. Gehört zu Phase 6 (Integration, BI, KI).

## Zweck

Die Seite *Business Intelligence* (`/bi`) zeigt die wichtigsten Kennzahlen aus Kasse, Bestand, Einkauf und
Kundenaufträgen. Jede Kennzahl ist **nachvollziehbar**: Formel, Datenherkunft und Annahmen stehen an der
Kennzahl, und der Drill-down führt bis zum einzelnen Bon, zur Bestellung oder zur Buchung. Die Werte werden bei
jedem Aufruf aus den gebuchten Daten berechnet; es gibt keine Zwischentabellen, die veralten können.

## Bedienung

- **Übersicht** (`/bi`): Kacheln je Bereich mit Wert und Veränderung zur Vorperiode (gleich lang, direkt
  davor). Pfeil und Text zeigen die Richtung, „besser“/„schlechter“ die Bewertung. Quoten werden in
  Prozentpunkten verglichen, alle anderen Kennzahlen in Prozent. Darunter der vollständige KPI-Katalog.
- **Filter:** Zeitraum (Vorgaben wie „Letzte 30 Tage“, „Vormonat“, „Laufendes Jahr“ oder frei, höchstens drei
  Jahre), Markt und Hauptwarengruppe. Die Filter stehen in der Adresse und lassen sich als Link teilen.
- **Drill-down** (`/bi/<kennzahl>`): Definition, Verlauf je Woche (bis 120 Tage) oder Monat mit
  Tabellenansicht, Aufschlüsselung nach Warengruppe, Markt und Artikel (bzw. Lieferant) und die Belege. Wert je
  Beleg und je Ausprägung werden mit derselben Formel berechnet; Summen ergeben den Gesamtwert. Anteile stehen
  nur bei Summen, nicht bei Durchschnitten (Ø Bonwert) oder Bonzahlen, weil ein Bon mehrere Warengruppen
  enthalten kann.
- **Stichtagskennzahlen** (Lagerwert, Mindestbestand, offene Aufträge) gelten für heute und haben keinen
  Vorperiodenvergleich.

Recht: `report.read` (Administration, Marktleitung, Einkauf). REST: `GET /api/v1/bi/kpis` und
`GET /api/v1/bi/kpis/<kennzahl>` mit `from`, `to`, `storeId`, `categoryId` (siehe OpenAPI 0.13.0).

## KPI-Katalog

| Bereich | Kennzahl | Einheit | Formel |
|---|---|---|---|
| Umsatz | Umsatz brutto | € | Summe Bruttobetrag aller Artikelpositionen auf abgeschlossenen Verkaufsbons |
| Umsatz | Umsatz netto | € | Summe Nettobetrag (Brutto ÷ (1 + Steuersatz)) aller Artikelpositionen auf abgeschlossenen Verkaufsbons |
| Umsatz | Verkaufsbons | Anzahl | Anzahl abgeschlossener Verkaufsbons mit mindestens einer Artikelposition |
| Umsatz | Ø Bonwert | € | Umsatz brutto ÷ Verkaufsbons |
| Umsatz | Rohertrag (geschätzt) | € | Summe je Artikelposition: Umsatz netto − Menge × Einstand |
| Umsatz | Rohertragsquote | % | Rohertrag ÷ Umsatz netto der Positionen mit bekanntem Einstand |
| Umsatz | Erstattungsquote | % | Erstattungen für Kundenretouren an der Kasse (brutto) ÷ Umsatz brutto |
| Kundenaufträge | Zahlungen auf Kundenaufträge | € | Summe Bruttobetrag der Positionen „Kundenauftrag“ auf abgeschlossenen Bons |
| Kundenaufträge | Offene Kundenaufträge | Anzahl | Anzahl Kundenaufträge mit Status bestätigt, bereitgestellt oder teilweise ausgegeben |
| Bestand | Lagerwert zum Einstand | € | Summe je Artikel und Lagerplatz: Bestandsmenge (alle Bestandsarten) × Einstand |
| Bestand | Artikel unter Mindestbestand | Anzahl | Anzahl aktiver und auslaufender Artikel, deren freier Bestand unter dem Mindestbestand liegt |
| Bestand | Abschriften, Bruch und Schwund | € | Summe der Abgangsmengen aus Buchungen Abschrift, Bruch und Diebstahl/Schwund × Einstand |
| Bestand | Lagerumschlag (pro Jahr) | Faktor | Wareneinsatz der Verkaufsbuchungen im Zeitraum, auf ein Jahr hochgerechnet ÷ Lagerwert heute (beides zum Einstand) |
| Einkauf | Bestellvolumen netto | € | Summe Menge × Einkaufspreis aller Bestellpositionen, deren Bestellung im Zeitraum bestellt wurde |
| Einkauf | Liefertreue | % | Anteil der Bestellungen, deren erster gebuchter Wareneingang spätestens am bestätigten (sonst gewünschten) Liefertermin lag |

Die vollständige Datenherkunft (Tabellen und Felder) und die Annahmen jeder Kennzahl stehen im Code
(`src/modules/bi/catalog.ts`) und auf der Seite; Katalog und Anzeige kommen aus derselben Quelle.

## Annahmen und Grenzen

- **Zeitraum** in Ortszeit Berlin, Tagesgrenzen auch bei Sommer- und Winterzeit korrekt.
- **Einstand:** Rohertrag, Lagerwert, Abschriften und Lagerumschlag nutzen den **heutigen** Einstand des
  Hauptlieferanten (Listen-EK − Rabatte + Bezugskosten), nicht den Einstand zum Verkaufszeitpunkt. Artikel ohne
  Einstand fehlen; die Abdeckung wird an der Kennzahl angezeigt.
- **Umsatz** nur aus abgeschlossenen Verkaufsbons der eigenen Kasse. Zahlungen auf Kundenaufträge und
  Erstattungen von Retouren sind eigene Kennzahlen. Netto je Position auf Cent gerundet.
- **Lagerumschlag** ist eine Näherung: Wareneinsatz im Zeitraum, auf ein Jahr hochgerechnet, geteilt durch den
  heutigen (nicht den durchschnittlichen) Lagerwert.
- **Liefertreue:** eine Bestellung ist pünktlich, wenn ihr erster gebuchter Wareneingang spätestens am
  bestätigten (sonst gewünschten) Liefertermin liegt. Bestellungen ohne Termin zählen nicht.
- **Markt- und Warengruppenfilter:** Kennzahlen ohne Warengruppenbezug (Bestellvolumen, Liefertreue,
  Kundenaufträge) bleiben beim Warengruppenfilter ungefiltert und sind so gekennzeichnet. Gefiltert wird nach
  Hauptwarengruppen.
- **Datenmenge:** berechnet wird beim Aufruf. Für die Größe eines Baumarkts (einige zehntausend Bonpositionen
  je Monat) reicht das; für mehrere Jahre über viele Märkte ist eine vorberechnete Tagesverdichtung im Backlog
  vorgesehen.

## Demodaten

Der Seed bucht vier Kassentage (vor 25, 18, 11 und 4 Tagen) mit je vier bis fünf Bons, damit die Kennzahlen
Werte zeigen. Weil Preise revisionssicher sind und nicht rückwirkend geändert werden können, legt der Seed
dafür je Artikel einen gleich hohen, bereits abgelaufenen Vorpreis an.

## Tests

- Unit (`src/modules/bi/catalog.test.ts`): Formeln, nicht berechenbare Quoten, Mindestbestand über Lagerorte,
  Hochrechnung des Umschlags, Aufschlüsselung und Anteile, Wochen- und Monatsgrenzen, Anzeigeformat.
- Integration (`tests/integration/bi.test.ts`): Werte aus echten Kassenbons, Vorperiode, Summenabgleich
  (Warengruppe, Markt, Artikel, Belege, Verlauf), Filter, Mindestbestand, Rechte, Berliner Tagesgrenzen.
- E2E (`tests/e2e/bi.spec.ts`): Marktleitung öffnet die Kennzahlen, klappt den Umsatz bis zum Bon auf; Filter
  nach Warengruppe; Lager hat keinen Zugriff.
