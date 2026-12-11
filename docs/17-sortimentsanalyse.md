# Sortimentsanalyse: ABC/XYZ und Langsamdreher (Phase 5, zweiter Teil)

Dieses Dokument beschreibt, wie MÜLLER ONE das Sortiment nach Umsatz (ABC) und Gleichmäßigkeit des Absatzes (XYZ)
einteilt, Langsamdreher erkennt und die Klassen in den Artikelstamm übernimmt. Vorläufige Vorgaben stehen in
[00-annahmen-und-entscheidungen.md](00-annahmen-und-entscheidungen.md) (A31–A33).

## Datengrundlage

- Absatz = Verkäufe (`SALE`) abzüglich Kundenretouren (`CUSTOMER_RETURN`); stornierte Buchungen heben sich mit
  ihrer Gegenbuchung auf. Quelle ist das unveränderliche Bestandsbuch, also auch Ausgaben aus Kundenaufträgen.
  Reservierungen, Umlagerungen, Abschriften und Inventurdifferenzen zählen nicht als Absatz.
- Zeitraum: die letzten *n* Perioden zu 30 Tagen bis heute (Standard 12, also rund ein Jahr). Feste 30-Tage-Perioden
  statt Kalendermonaten machen die Perioden gleich lang und schließen den laufenden Monat ein.
- Bewertung (Umsatz): Absatzmenge × heute gültiger Verkaufspreis brutto der zentralen Preisliste. Ohne
  Verkaufspreis wird mit dem Einstandspreis des Hauptlieferanten bewertet („zum EK“), ohne beides mit 0
  (Hinweis auf der Seite). Kassenverkäufe sind Verkaufsbuchungen im Bestandsbuch und zählen mit; Deckungsbeiträge aus Kassenumsätzen folgen.
- Analysiert werden Artikel im Status *aktiv*, *Auslaufartikel* und *gesperrt*; Entwürfe und ausgelistete Artikel nicht.

## ABC-Analyse

Artikel absteigend nach Umsatz sortiert. Liegt der kumulierte Umsatzanteil **vor** dem Artikel unter der A-Grenze
(Standard 80 %), ist er A; unter der B-Grenze (Standard 95 %) B; sonst C. Der Artikel, der eine Grenze
überschreitet, gehört damit noch zur höheren Klasse. Artikel ohne Umsatz sind immer C.

## XYZ-Analyse

Variationskoeffizient (Standardabweichung durch Mittelwert) der Absatzmengen je Periode:

| Klasse | Variationskoeffizient (Standard) | Bedeutung |
| --- | --- | --- |
| X | bis 0,5 | gleichmäßiger Absatz, gut planbar |
| Y | bis 1,0 | schwankend (Saison, Aktionen) |
| Z | darüber oder ohne Absatz | unregelmäßig, schwer planbar |

Gezählt werden nur volle Perioden seit der ersten Bestandsbewegung des Artikels. Unter drei Perioden bleibt die
XYZ-Klasse offen („XYZ offen“); bei der Übernahme bleibt dann der bisherige Wert im Artikelstamm stehen.

## Matrix und Empfehlungen

Die Seite *Assortment Management* (`/assortment`) zeigt die 3 × 3-Matrix mit Anzahl Artikel und Umsatzanteil je
Feld sowie eine Empfehlung (z. B. AX: knapp disponieren, nie ausverkaufen; CZ: Auslistung oder Bestellartikel
prüfen). Die Empfehlungen sind Hinweise; das System ändert weder Dispositionsparameter noch Sortimentsstatus.
Ein Klick auf ein Feld filtert die Artikelliste. Die Liste zeigt Rang, Absatz, Umsatz, kumulierten Anteil, Klasse
(und die bisherige, wenn sie abweicht), den Absatzverlauf als Linie, Bestand mit Lagerwert zum EK, Reichweite und
den letzten Verkauf. Filter: Matrixfeld, Warengruppe, Suche, „Klasse geändert“, „Ohne Absatz“. Bis zu 500 Zeilen
werden angezeigt; der CSV-Export (Semikolon, deutsches Zahlenformat) enthält alle.

## Langsamdreher

Ein Artikel ist Langsamdreher, wenn er Bestand hat und seit mindestens *n* Tagen (Standard 90) nicht verkauft
wurde, oder noch nie. Die Ansicht sortiert nach gebundenem Kapital (Bestand × Einstandspreis), damit die teuersten
Fälle oben stehen. Saisonartikel außerhalb der Saison erscheinen hier bewusst auch; die Entscheidung trifft der
Mensch.

## Übernahme in den Artikelstamm

Wer `assortment.manage` hat, schreibt die berechneten Klassen mit **Klassen übernehmen** in die Felder
*ABC-Klasse* und *XYZ-Klasse* des Artikelstamms: alle Artikel mit geänderter Klasse oder, bei aktivem Filter, nur
die angezeigten. Jede Änderung steht in der Artikelhistorie („ABC/XYZ aus der Sortimentsanalyse übernommen“, mit
Umsatz und Variationskoeffizient), die Versionsnummer des Artikels steigt. Zusätzlich entsteht ein unveränderliches
Übernahmeprotokoll (`assortment_runs`) mit Zeitraum, Vorgaben, Matrix und geänderten Artikeln. Ein Artikel, dessen
Klasse zwischen Berechnung und Schreiben anderweitig geändert wurde, wird übersprungen.

## Vorgaben

Unter *Vorgaben* (`/assortment/settings`): Zeitraum (3–36 Perioden), A- und B-Grenze in Prozent (A < B < 100),
X- und Y-Grenze des Variationskoeffizienten (0 < X < Y ≤ 10) und die Frist für Langsamdreher (7–730 Tage). Die
Regeln prüft auch die Datenbank (CHECK-Constraints); jede Änderung wird protokolliert.

## Rechte

| Recht | Bedeutung | Rollen |
| --- | --- | --- |
| `assortment.read` | Analyse, Matrix, Langsamdreher und Export einsehen | Administration, Marktleitung, Einkauf, Stammdatenpflege |
| `assortment.manage` | Klassen übernehmen, Vorgaben ändern | Administration, Marktleitung, Einkauf |

## REST-API

| Methode und Pfad | Zweck |
| --- | --- |
| `GET /api/v1/assortment?view=&cell=&abc=&categoryId=&q=` | Analyse mit Matrix, Kennzahlen und gefilterter Artikelliste |
| `GET /api/v1/assortment/export` | CSV mit denselben Filtern |
| `POST /api/v1/assortment/apply` | Klassen übernehmen (`productIds` optional) |
| `GET/PUT /api/v1/assortment/settings` | Vorgaben |

OpenAPI-Beschreibung: `/api/v1/openapi.json`, Version 0.6.0.

## Demodaten

Der Seed bucht für zwölf Demoartikel eine rückdatierte Absatzhistorie über zwölf Perioden (gleichmäßig, schwankend,
saisonal, projektbezogen) und davor einen Anfangsbestand in gleicher Höhe, sodass der heutige Bestand unverändert
bleibt. Die Buchungen sind als Demodaten gekennzeichnet und werden nur einmal angelegt.

## Grenzen dieses Stands

- Umsatz zu heutigen Preisen statt tatsächlicher Kassenumsätze; kein Deckungsbeitrag.
- Keine automatische Anpassung von Mindestbestand oder Sicherheitsbestand aus der Klasse.
- Keine Analyse je Markt; ausgewertet wird der gesamte Mandant.
- Die Berechnung läuft bei jedem Aufruf; bei sehr großem Sortiment wäre eine nächtliche Vorberechnung nötig
  (nicht gemessen).
