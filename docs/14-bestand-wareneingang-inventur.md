# Bestand, Wareneingang und Inventur (Phase 3)

Dieses Dokument beschreibt, wie MÜLLER ONE Bestände führt, wie Ware eingeht und wie Inventuren ablaufen.
Fachliche Vorgaben, die noch zu entscheiden sind, stehen in [00-annahmen-und-entscheidungen.md](00-annahmen-und-entscheidungen.md)
(A16–A20, E5, E6, E7).

## Grundprinzip: das Bestandsbuch

Jede Bestandsänderung ist ein **Beleg** (`stock_postings`) mit einer oder mehreren **Bewegungen** (`stock_movements`).
Beide Tabellen sind unveränderlich: Datenbank-Trigger weisen `UPDATE` und `DELETE` ab. Eine falsche Buchung wird
nicht geändert, sondern per **Storno** mit einer Gegenbuchung ausgeglichen; beide Belege bleiben sichtbar.

Der aktuelle Bestand (`stock_balances`) wird ausschließlich von einem Datenbank-Trigger aus den Bewegungen
fortgeschrieben. Direkte Änderungen an `stock_balances` lehnt die Datenbank ab. Damit lässt sich jeder Bestand jederzeit
aus dem Bestandsbuch nachrechnen.

### Bestandsarten

| Bestandsart | Bedeutung | Darf negativ werden? |
| --- | --- | --- |
| frei (`UNRESTRICTED`) | verkaufbar | je nach Regel (Standard: ja, mit Warnung) |
| reserviert (`RESERVED`) | für Kunden zurückgelegt | nein |
| gesperrt (`BLOCKED`) | z. B. Qualitätsprüfung, Rückruf | nein |
| beschädigt (`DAMAGED`) | nicht verkaufbar | nein |

**Buchbestand** = Summe aller vier Arten. **Verfügbar** = frei. Der **Zulauf** (offene Menge aus freigegebenen und
bestellten Bestellungen) steht seit Phase 4 in der Artikelansicht, siehe [15-einkauf-bestellwesen.md](15-einkauf-bestellwesen.md).

### Buchungsarten

Anfangsbestand, Wareneingang, Verkauf, Kundenretoure, Lieferantenretoure, Umlagerung, Abschrift, Bruch, Diebstahl,
Inventurdifferenz, Reservierung, Reservierungsauflösung, Statuswechsel (z. B. frei → gesperrt), Gebindeumwandlung
(z. B. Palette in Säcke), Displayauflösung und Storno. Abschrift, Bruch, Diebstahl, Statuswechsel und Storno
verlangen einen Grund.

## Sicherheit gegen Doppel- und Fehlbuchungen

- **Idempotenz:** Jede Buchung trägt einen Schlüssel (`UNIQUE(organization_id, idempotency_key)`). Kommt dieselbe
  Anfrage zweimal an (Doppelklick, Netzwerkwiederholung, Scanner prellt), entsteht genau eine Buchung; die zweite
  Anfrage erhält das Ergebnis der ersten. Kommt derselbe Schlüssel mit **anderem** Inhalt, wird abgelehnt
  (`IDEMPOTENCY_MISMATCH`). Über die REST-API kann der Schlüssel als Header `Idempotency-Key` gesendet werden.
  Wareneingang und Inventur verwenden feste Schlüssel je Beleg (`GR:<id>`, `INV:<id>`).
- **Gleichzeitige Buchungen:** Betroffene Bestandszeilen werden in fester Reihenfolge gesperrt (`SELECT … FOR UPDATE`),
  es gehen keine Änderungen verloren und es gibt keine Verklemmungen (getestet mit 20 parallelen Buchungen).
- **Mengen:** höchstens drei Nachkommastellen und nicht mehr, als die Einheit erlaubt (Stück nur ganzzahlig). Es wird
  nie stillschweigend gerundet.
- **Negative Bestände:** Regel „Erlauben“, „Warnen“ (Standard) oder „Sperren“ unter *Lagerstruktur und Regeln*.

## Märkte, Lager und Lagerplätze pflegen

Unter *Lagerstruktur und Regeln* (`/inventory/settings`, Recht `inventory.settings`) gilt:

- **Märkte:** Name, Anschrift und Land lassen sich ändern, das Kürzel bleibt fest. Jede Änderung wird mit alten und
  neuen Werten protokolliert.
- **Deaktivieren** von Markt, Lager oder Lagerplatz wird abgelehnt, solange noch etwas daran hängt: Bestand,
  Standard-Wareneingangsplatz, aktive Kasse, offene Bestellungen mit Lieferung dorthin, laufende Inventur oder (beim
  Markt) offene Kundenaufträge. Die Meldung nennt alle Gründe. Der letzte aktive Markt bleibt immer aktiv. Ein Lager
  lässt sich in einem deaktivierten Markt nicht aktivieren.
- **Lagerplätze in Serie:** Gang von/bis (Buchstaben oder Zahlen), Regal von/bis und optional Fach von/bis ergeben
  Nummern wie `A-01-01`. Vor dem Anlegen zeigt eine Vorschau alle Nummern, vorhandene werden übersprungen. Höchstens
  2.000 Plätze je Serie.

## Reservierungen

Ware wird für einen Bezug (z. B. Kundenname) an einem Lagerplatz reserviert und wandert von „frei“ nach
„reserviert“. Reservieren ist nur aus freiem Bestand möglich, unabhängig von der Regel für negative Bestände.
Eine Reservierung kann aufgelöst (zurück nach „frei“) oder ausgegeben (Ware verlässt den Bestand) werden.
Mit Ablaufdatum löst der Hintergrunddienst sie automatisch auf. Kundenaufträge mit automatischer Reservierung
folgen in Phase 5.

## Wareneingang

1. **Anlegen:** Lieferant, Lieferscheinnummer (je Lieferant eindeutig, doppelte Erfassung wird abgewiesen), optional
   Lieferscheindatum, Ziellagerplatz und eine offene **Bestellung** des Lieferanten (seit Phase 4: offene Bestellmengen
   werden Sollmengen, die Lieferung wird beim Buchen in der Bestellung fortgeschrieben, siehe
   [15-einkauf-bestellwesen.md](15-einkauf-bestellwesen.md)). Ohne Bestellung kann eine fremde Bestellnummer als Text erfasst werden.
2. **Scannen:** Barcode, Artikelnummer oder Lieferanten-Artikelnummer, Abschluss mit Enter. Jeder Scan zählt die
   Menge hoch. Mit dem Schalter „Beschädigt“ geht die Menge in den beschädigten Bestand. Artikel, die der Lieferant
   laut Stammdaten nicht führt, werden als Falschlieferung markiert. Artikel mit eigenem Standardlagerplatz werden
   dort eingebucht.
3. **Prüfen:** Je Position lassen sich Lieferscheinmenge (Soll), Ist, beschädigt, Lagerplatz und „zurückweisen“
   pflegen. Das **Differenzprotokoll** zeigt Über-, Unter- und Falschlieferung, Beschädigung, Zurückweisung und
   Artikel ohne gültigen Preis. Es lässt sich drucken.
4. **Buchen:** in einer Transaktion: Bestandsbuchung, Preisschilder (Druckauftrag im Label Studio),
   Einräumaufgaben je Lagerplatz und das eingefrorene Differenzprotokoll. Erneutes Buchen bucht nicht doppelt.
5. **Einräumen:** Aufgaben werden auf der Wareneingangsseite oder in der Übersicht als erledigt bestätigt.
6. **Storno:** ein Entwurf wird verworfen; ein gebuchter Wareneingang wird per Gegenbuchung storniert
   (Recht `inventory.reverse`), offene Einräumaufgaben und ein noch nicht gedruckter Etikettenauftrag werden geschlossen.

**Noch nicht enthalten:** Scannen von Einkaufsgebinden (Palette) mit automatischer Umrechnung im
Wareneingang (die Bestellung selbst rechnet um), Upload des Lieferscheins (wartet auf E7).

## Inventur

1. **Anlegen** (Recht `stocktaking.manage`): Stichtagsinventur für ein ganzes Lager oder Teilinventur für ausgewählte
   Lagerplätze und/oder eine Warengruppe, wahlweise als **Blindzählung**. Der **Stichtag** ist der Moment des
   Anlegens: Der Buchbestand wird in diesem Augenblick festgehalten.
2. **Sperre:** Bis zur Buchung oder zum Abbruch sind die betroffenen Lagerplätze (bei Teilinventur mit Warengruppe nur
   deren Artikel) für andere Buchungen gesperrt (`STOCK_LOCKED`). So kann sich der Bestand zwischen Stichtag und
   Zählung nicht verändern, und die Differenz ist eindeutig: **Differenz = gezählt − Buchbestand zum Stichtag**.
   Sich überschneidende Inventuren werden abgewiesen.
3. **Zählen** (Recht `stocktaking.count`): Lagerplatz wählen, Artikel scannen, Menge eingeben – als Ersatz der
   bisherigen Zählung oder hinzuzählen. Bei Blindzählung sehen Zählende den Buchbestand nicht (auch nicht über die API).
   Artikel, die nicht erwartet wurden, werden mit Buchbestand 0 aufgenommen. Jede Einzelzählung wird unveränderlich
   gespeichert.
4. **Auswerten:** Die Marktleitung sieht Buchbestand, Differenz und Differenzwert (Einstandspreis) und kann einzelne
   Positionen zur **Nachzählung** zurückgeben (neue Zählrunde).
5. **Buchen:** Die Differenzen werden als eine Inventurbuchung ins Bestandsbuch geschrieben, die Sperre endet.
   Ungezählte Positionen müssen ausdrücklich mit 0 gebucht werden. Liegt der Differenzwert über der Schwelle
   (Standard 500 €), muss eine andere Person buchen als die, die die Inventur angelegt hat.

## Oberflächen

| Seite | Inhalt |
| --- | --- |
| `/inventory` | Bestandsübersicht mit Filtern (unter Mindestbestand, negativ, reserviert, gesperrt, beschädigt) und Suche |
| `/inventory/{Artikel}` | Bestand je Lagerplatz und Bestandsart, Bewegungen, Reservierungen |
| `/inventory/post` | manuelle Buchung (Umlagerung, Abschrift, Bruch, Retouren, Statuswechsel, Gebindeumwandlung …) |
| `/inventory/journal` | Buchungsjournal mit Storno |
| `/inventory/reservations` | Reservierungen anlegen, auflösen, ausgeben |
| `/inventory/settings` | Lagerstruktur (Lager, Lagerplätze) und Bestandsregeln |
| `/goods-receipts`, `/goods-receipts/{id}` | Wareneingänge, Scan-Arbeitsplatz, Differenzprotokoll, Einräumaufgaben |
| `/stocktaking`, `/stocktaking/{id}` | Inventuren, Zählen, Auswerten und Buchen |

Alle Funktionen stehen auch über die REST-API (`/api/v1/inventory/…`, `/api/v1/goods-receipts/…`,
`/api/v1/stocktaking/…`) zur Verfügung; die Beschreibung liefert `/api/v1/openapi.json`.

## Demodaten

`npm run db:seed` legt (nur für Entwicklung, gekennzeichnet als DEMODATEN) Lagerplätze für alle Standardlagerplätze der
Demoartikel, Anfangsbestände (jeder vierte Artikel bewusst unter Mindestbestand), eine Reservierung und einen
Wareneingang in Erfassung an.
