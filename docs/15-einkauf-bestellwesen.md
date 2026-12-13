# Einkauf, Bestellwesen und Disposition (Phase 4)

Dieses Dokument beschreibt, wie in MÜLLER ONE Lieferanten gepflegt, Bestellvorschläge berechnet, Bestellungen
freigegeben und gegen den Wareneingang verfolgt werden. Vorläufige Vorgaben stehen in
[00-annahmen-und-entscheidungen.md](00-annahmen-und-entscheidungen.md) (A21–A24, E12).

## Überblick: der Weg einer Bestellung

```
Bestellvorschlag ──► Entwurf ──► (Freigabe) ──► Freigegeben ──► Bestellt ──► Teilweise geliefert ──► Vollständig geliefert
   (Disposition)      │  ▲          │ ablehnen      │  PDF an den      │  Auftrags-     │  Wareneingang
                      │  └──────────┘ mit Kommentar │  Lieferanten     │  bestätigung   │  gegen Bestellung
                      └──► Storniert                └──► Storniert     └──► Abgeschlossen (Rest storniert)
```

| Status | Bedeutung | Wer |
| --- | --- | --- |
| Entwurf | Positionen, Mengen, Preise, Lieferort und Liefertermin änderbar | Einkauf |
| Wartet auf Freigabe | Bestellwert ≥ Freigabeschwelle; eine zweite Person muss freigeben | Marktleitung |
| Freigegeben, nicht übermittelt | Bestellschein (PDF) an den Lieferanten senden, dann als übermittelt kennzeichnen | Einkauf |
| Bestellt | beim Lieferanten; Auftragsbestätigung (Nummer, bestätigter Termin) kann erfasst werden | Einkauf |
| Teilweise geliefert | mindestens ein Wareneingang gebucht, Rest offen (Rückstand) | Lager |
| Vollständig geliefert | alle Positionen geliefert; ein Storno des Wareneingangs öffnet die Bestellung wieder | – |
| Abgeschlossen (Rest storniert) | offener Rest bewusst geschlossen, mit Grund | Einkauf |
| Storniert | ohne Lieferung storniert, mit Grund | Einkauf |

Die erlaubten Statuswechsel prüft nicht nur der Dienst, sondern auch ein Datenbank-Trigger
(`mueller_purchase_order_guard`). Bestellungen werden nie gelöscht; Positionen sind nur im Entwurf änderbar
(Trigger `mueller_purchase_order_item_guard`), danach ändert sich nur noch die gelieferte Menge.
Lieferant und Bestellnummer sind ab der Freigabe unveränderlich. Belegnummern sind lückenlos: `BE-2026-00001`.

## Freigabe (Vier-Augen-Prinzip)

- Unterhalb der **Freigabeschwelle** (2.500 € netto, entschieden am 10.12.2026, A21) gibt das System die Bestellung beim Absenden
  automatisch frei und vermerkt das im Verlauf („automatisch (unter Freigabeschwelle)“).
- Ab der Schwelle wartet die Bestellung auf eine Person mit dem Recht `purchase.approve` (Marktleitung).
  Die einreichende Person darf nicht selbst freigeben: Der Dienst lehnt das ab (403), und ein `CHECK`-Constraint
  (`approved_by_id <> submitted_by_id`) verhindert es auch bei direktem Datenbankzugriff.
- Ablehnen verlangt eine Begründung; die Bestellung geht mit Kommentar zurück in den Entwurf und kann erneut
  eingereicht werden. Die einreichende Person kann die Anfrage auch selbst zurückholen.

## Bestellvorschlag (Bestellpunktverfahren)

Der Vorschlag ist eine Rechenhilfe, keine automatische Bestellung. Für jeden aktiven Artikel mit aktivem
Lieferanten gilt (Rechenweg in `src/modules/purchasing/calc.ts`, je Zeile in der Oberfläche unter „Rechenweg“):

1. **Verfügbar** = freier Bestand (alle Lagerplätze) + **Zulauf** (offene Menge aus freigegebenen und bestellten
   Bestellungen).
2. **Meldebestand** = gepflegter Mindestbestand; sonst Sicherheitsbestand + Tagesbedarf × Lieferzeit; sonst
   Sicherheitsbestand. Ohne jede dieser Angaben wird der Artikel nicht disponiert.
3. **Tagesbedarf** = Verkaufsbuchungen der letzten *n* Tage ÷ *n* (Vorgabe 90 Tage, A22).
4. **Lieferzeit**: Artikel beim Lieferanten → Lieferant → Wiederbeschaffungszeit im Artikelstamm.
5. Ist *Verfügbar ≤ Meldebestand*, wird bis zum **Höchstbestand** aufgefüllt (ohne Höchstbestand bis zum doppelten
   Meldebestand).
6. Die Menge wird **aufgerundet**: auf die Mindestbestellmenge, dann auf ganze Verpackungseinheiten (Einkaufseinheit
   des Artikels, z. B. Palette = 40 Sack, sonst Verpackungsmenge) und auf die zulässigen Nachkommastellen der Einheit.

Dringend markiert sind Artikel, deren freier Bestand negativ ist oder unter dem Sicherheitsbestand liegt.
Artikel, die schon in einem Entwurf oder einer Freigabe stehen, werden angezeigt, aber nicht erneut übernommen.
Die Einkäuferin wählt Zeilen aus, ändert Mengen und erzeugt daraus mit einem Klick **je Lieferant einen Entwurf**.
Gleichzeitige Übernahmen werden über eine Transaktionssperre serialisiert; doppelt übernommene Artikel lehnt
der Dienst ab (409 `ALREADY_PLANNED`). Liefertermin des Entwurfs = heute + längste Lieferzeit der Positionen.

## Positionen, Einheiten und Preise

- Bestellt wird in der Einkaufseinheit (z. B. Palette, Rolle) oder in der Basiseinheit. Gespeichert werden Bestellmenge,
  Bestelleinheit, Umrechnungsfaktor und die Menge in Basiseinheit; ein `CHECK` sichert
  `quantity = order_quantity × order_unit_factor`. Mengen, die in der Einheit nicht zulässig sind (1,5 Paletten),
  werden abgelehnt, nicht gerundet.
- Der **Netto-EK je Basiseinheit** wird aus den Lieferantenkonditionen übernommen (Listen-EK − Rabatt) und kann
  je Position überschrieben werden. Hinweise erscheinen bei fehlender Lieferantenzuordnung, Unterschreiten der
  Mindestbestellmenge, Mengen, die keine ganze Verpackungseinheit sind, und Preisabweichung vom Konditions-EK.
- Gesperrte oder ausgelistete Artikel können nicht bestellt werden; jeder Artikel steht höchstens einmal in einer Bestellung.
- Mindestbestellwert und Frachtfreigrenze des Lieferanten werden als Warnung angezeigt, nicht erzwungen.

## Bestellschein (PDF)

`/api/v1/purchase-orders/{id}/pdf` erzeugt einen A4-Bestellschein mit Kopf (Lieferant, Kundennummer, Lieferort,
Liefertermin), Positionen mit Lieferantenartikelnummer, Bestellmenge und Einheit, Nettowerten und Hinweis.
Nicht freigegebene Bestellungen tragen das Wasserzeichen „ENTWURF – nicht freigegeben“. Die elektronische
Übermittlung (E-Mail-Versand, EDI ORDERS) folgt mit dem Integration Hub (Phase 6); bis dahin wird nach dem Versand
manuell „Als übermittelt kennzeichnen“ geklickt.

## Wareneingang gegen die Bestellung

- Beim Anlegen eines Wareneingangs kann eine offene Bestellung des Lieferanten gewählt werden (auch direkt über
  „Wareneingang erfassen“ in der Bestellung). Dann werden die **offenen Bestellmengen** als Sollmengen übernommen,
  der Lieferort als Ziel vorgeschlagen und die Bestellnummer als Referenz gespeichert.
- Gescannte Artikel, die nicht bestellt sind, werden als „nicht bestellt“ markiert und im Differenzprotokoll
  ausgewiesen. Unterlieferungen erscheinen als „Rest bleibt in der Bestellung offen“.
- Beim Buchen schreibt dieselbe Transaktion die gelieferte Menge in die Bestellpositionen fort (Zeilensperre auf
  die Bestellung) und setzt den Status auf *Teilweise* bzw. *Vollständig geliefert*. Ein Storno des Wareneingangs
  nimmt die Menge wieder zurück. Je Bestellung darf nur ein Wareneingang gleichzeitig in Erfassung sein.
- In der Bestandsansicht eines Artikels zeigt die Zeile **Zulauf** die offene Bestellmenge, den nächsten Termin
  und die Bestellungen.

## Lieferanten (Supplier Center)

Lieferantenstamm mit Nummer, Name, Ansprechpartner, E-Mail (allgemein und für Bestellungen), Telefon, Anschrift,
GLN, unserer Kundennummer, Mindestbestellwert, Frachtfreigrenze, Standard-Lieferzeit, Zahlungsbedingungen und
Notiz. Lieferanten werden nicht gelöscht, sondern deaktiviert; mit offenen Bestellungen ist das nicht möglich.
Änderungen sind per Versionsnummer gegen gleichzeitiges Überschreiben geschützt und stehen feldweise in der
Änderungshistorie. Die Detailseite zeigt die zugeordneten Artikel mit Netto-EK, Mindestmenge und Lieferzeit sowie
die letzten Bestellungen. Artikelbezogene Konditionen (Lieferantenartikelnummer, Listen-EK, Mindestbestellmenge,
Lieferzeit) werden weiterhin im Artikelstamm gepflegt.

## Rechnungsprüfung

*Einkauf → Rechnungen* (`/purchasing/invoices`) gleicht Lieferantenrechnungen gegen Bestellung und Wareneingang ab
(dreifacher Abgleich). Rechenregeln in `src/modules/purchasing/invoice-calc.ts`.

**Ablauf**

```
In Erfassung ──► abschließen ──► ohne Abweichung: Zur Zahlung freigegeben (automatisch)
     ▲                      └──► mit Abweichung: wartet auf Freigabe ──► freigegeben (mit Begründung)
     │                                                      └──► beanstandet ──► wieder bearbeiten / stornieren
     └──────────── wieder bearbeiten ◄──────────────────────────────┘
```

1. **Erfassen** zu einer Bestellung, die mindestens bestellt ist und Wareneingang hat (auch direkt aus der Bestellung,
   „Rechnung erfassen“). Die Positionen werden mit der **gelieferten, noch nicht berechneten Menge zum Bestellpreis**
   vorbelegt und dann an den Beleg angepasst: Menge, Netto-Preis je Basiseinheit, Fracht/Zuschläge, Rechnungsbetrag brutto.
2. **Abschließen:** Zuerst muss die Summe stimmen (Rechnungsbetrag laut Beleg = Summe der Positionen + Steuer, Toleranz
   5 Cent); sonst wird nicht abgeschlossen. Dann wird je Position geprüft:

| Prüfung | Abweichung, wenn … | Hinweis (keine Abweichung) |
| --- | --- | --- |
| Menge | berechnete Menge > geliefert − zurückgesandt − bereits berechnet | weniger berechnet (Teilrechnung) |
| Preis | Rechnungspreis > Bestellpreis und außerhalb der Toleranz (A45: höchstens 2 % **und** 10 € Mehrbetrag je Position) | in Toleranz oder günstiger |
| Bezug | Artikel steht nicht in der Bestellung | – |
| Fracht/Zuschläge | Betrag > 0 (nicht bestellt) | – |

   Ohne Abweichung ist die Rechnung sofort **zur Zahlung freigegeben**. Mit Abweichung wartet sie auf eine zweite Person
   mit `purchase.approve` (Vier-Augen-Prinzip, auch per `CHECK`-Constraint): **freigeben** mit Begründung oder
   **beanstanden** (Lieferant wird um Korrektur gebeten). Abweichungen und Mehrbetrag werden beim Abschließen gespeichert.
3. Beanstandete oder wartende Rechnungen können **wieder bearbeitet** (z. B. nach Korrektur) oder **storniert** werden;
   freigegebene nicht (dafür Gutschrift des Lieferanten).

**Regeln und Schutz**

- „Bereits berechnet“ sind Mengen aus Rechnungen, die auf Freigabe warten oder freigegeben sind. Rücksendungen an den
  Lieferanten (versandt oder gutgeschrieben) mindern die berechenbare Menge.
- Gleichzeitiges Abschließen zweier Rechnungen zur selben Bestellung wird über eine Zeilensperre auf die Bestellung
  nacheinander abgeglichen; doppelt berechnete Mengen fallen so immer auf.
- Die Rechnungsnummer des Lieferanten ist je Lieferant eindeutig (Groß-/Kleinschreibung egal, stornierte ausgenommen;
  eindeutiger Index). Rechnungen werden nie gelöscht; Positionen sind nur in Erfassung änderbar, Statuswechsel nur
  entlang des Ablaufs (Trigger `mueller_supplier_invoice_guard`, `mueller_supplier_invoice_item_guard`).
- Steuer je Steuersatz auf die Nettosumme, kaufmännisch gerundet; Fracht zum Regelsteuersatz (19 %).
- Interne Belegnummer `RE-2026-00001`. Jede Änderung steht im Verlauf der Rechnung.

Rechte: Ansehen `purchase.read`, Erfassen/Abschließen/Stornieren `purchase.order`, Abweichungen entscheiden
`purchase.approve`. Toleranzen ändern `purchase.settings` (Einkaufsregeln).

## Konditionen (Staffeln, Aktionspreise, Jahresbonus)

Am Lieferanten (Karte **Konditionen**) pflegt der Einkauf mit `supplier.manage`:

- **Staffelpreis**: Netto-EK je Basiseinheit für einen Artikel ab einer Bestellmenge, unbefristet oder mit
  Zeitraum. Ein befristeter Preis ab Menge 0 ist ein Aktions- oder Zeitpreis (auch eine angekündigte
  Preiserhöhung ab einem Datum).
- **Jahresbonus**: Prozentsatz auf das gesamte Bezugsvolumen eines Zeitraums ab einer Umsatzschwelle;
  mehrere Stufen mit demselben Zeitraum bilden eine Bonusstaffel, es gilt die höchste erreichte Stufe.

Preisfindung beim Bestellen (`src/modules/purchasing/conditions-calc.ts`): Für Menge (Basiseinheiten) und
Tag gilt die **günstigste anwendbare Kondition**, sonst der Listen-EK abzüglich Sofortrabatt. Das gilt für
neue Positionen, den Bestellvorschlag und das Anlegen aus dem Vorschlag. Die Position zeigt einen Hinweis,
wenn ihr Preis vom gültigen Konditionspreis abweicht, und nennt die nächste günstigere Staffel
(„Staffel: ab 400 gilt 3,95 €“). Der Bestellpreis wird mit der Position gespeichert; die Rechnungsprüfung
prüft gegen ihn, spätere Konditionsänderungen ändern bestehende Bestellungen nicht.

Konditionen werden nicht geändert oder gelöscht (Trigger), sondern mit Begründung **beendet** und neu
angelegt; Anlegen und Beenden stehen im Audit Log (`SupplierCondition`). Dieselbe Staffel (Artikel, Menge,
Zeitraum) bzw. dieselbe Bonusschwelle im selben Zeitraum ist nur einmal aktiv (409).

**Bonusstand** (mit `purchase.read`): Bezugsvolumen netto seit Beginn des Zeitraums = gebuchte
Wareneingänge zu Bestellpreisen (einwandfrei + beschädigt, ohne Zurückweisungen) abzüglich versandter
Lieferantenretouren (A47); dazu erreichte Stufe, Bonus bisher, Abstand zur nächsten Stufe und der
vergangene Anteil des Zeitraums.

## Lieferantenbewertung

Einkauf → **Bewertung** (`/purchasing/ratings`) zeigt eine Rangliste aller Lieferanten mit Belegen im
gewählten Zeitraum (Standard: letzte zwölf Monate ab Monatsanfang). Die Bewertung wird nicht gespeichert,
sondern jedes Mal aus den Belegen berechnet (`src/modules/purchasing/rating-calc.ts`), und lässt sich bis zur
einzelnen Bestellung, Lieferung, Retoure oder Rechnung zurückverfolgen.

| Kriterium | Gewicht | Formel | Bezugstag |
| --- | --- | --- | --- |
| Termintreue | 35 | Bestellungen, deren erster Wareneingang spätestens am bestätigten (sonst gewünschten) Termin gebucht wurde ÷ gelieferte Bestellungen mit Termin (gleiche Formel wie die BI-Kennzahl „Liefertreue“) | erster Wareneingang |
| Mengentreue | 25 | Wareneingangspositionen mit genau der Sollmenge ÷ Positionen mit Sollmenge; Falschlieferung und Zurückweisung zählen als Abweichung, beschädigt Geliefertes zählt als geliefert | Buchung des Wareneingangs |
| Qualität | 25 | Positionen ohne Beschädigung oder Zurückweisung ÷ alle Wareneingangspositionen; jede versandte Mängelretoure-Position (defekt, beschädigt, falscher Artikel, Rückruf) zählt als weitere mangelhafte Position | Buchung bzw. Versand der Retoure |
| Rechnungstreue | 15 | Abgeschlossene Rechnungen ohne Abweichung ÷ abgeschlossene Rechnungen (eine später freigegebene Abweichung bleibt eine Abweichung) | Abschluss der Rechnung |

- **Punktzahl** = gewichtetes Mittel der Kriterien × 100. Kriterien ohne Daten fallen heraus, ihr Gewicht
  verteilt sich anteilig (A46).
- **Note**: A ab 90 Punkten (zuverlässig), B ab 75 (mit Auffälligkeiten), darunter C (kritisch); Note immer
  mit Symbol und Text.
- **Vorläufig**: Mit weniger als drei Belegen (Bestellungen + Wareneingänge + Rechnungen) erhält ein
  Lieferant keinen Rang und steht am Ende der Liste.
- **Detailseite** (`/purchasing/ratings/{id}`): Punktzahl und Kriterien mit Datenbasis („2 von 3“),
  durchschnittlicher Verzug, Summe der Rechnungsabweichungen, alle Auffälligkeiten mit Beleglink und der
  Monatsverlauf der letzten zwölf Monate (auch als Tabelle).
- Am Lieferanten zeigt eine Karte die Bewertung der letzten zwölf Monate (mit `purchase.read`).


| Recht | Bedeutung | Rollen |
| --- | --- | --- |
| `supplier.read` | Lieferanten anzeigen | Administration, Marktleitung, Stammdaten, Einkauf |
| `supplier.manage` | Lieferanten anlegen, ändern, deaktivieren | Administration, Marktleitung, Stammdaten, Einkauf |
| `purchase.read` | Bestellungen, Bestellvorschlag, Zulauf einsehen | Administration, Marktleitung, Einkauf, Lager |
| `purchase.order` | Bestellungen anlegen, ändern, absenden, übermitteln, stornieren | Administration, Marktleitung, Einkauf |
| `purchase.approve` | Bestellungen ab der Freigabeschwelle freigeben oder ablehnen | Administration, Marktleitung |
| `purchase.settings` | Einkaufsregeln (Freigabeschwelle, Absatzzeitraum) ändern | Administration, Marktleitung |

## REST-API

| Methode und Pfad | Zweck |
| --- | --- |
| `GET/POST /api/v1/suppliers`, `GET/PATCH /api/v1/suppliers/{id}` | Lieferanten |
| `GET/POST /api/v1/purchase-orders`, `GET/PATCH /api/v1/purchase-orders/{id}` | Bestellungen (Liste mit Filtern und Zählern) |
| `POST /api/v1/purchase-orders/{id}/items`, `PATCH/DELETE …/items/{itemId}` | Positionen |
| `POST …/submit`, `…/decision`, `…/reopen`, `…/ordered`, `…/confirm`, `…/cancel` | Statuswechsel |
| `GET …/pdf` | Bestellschein |
| `GET/POST /api/v1/purchase-suggestions` | Bestellvorschlag berechnen und übernehmen |
| `GET/PUT /api/v1/purchasing/settings` | Einkaufsregeln (inkl. Preistoleranzen der Rechnungsprüfung) |
| `GET/POST /api/v1/supplier-invoices`, `GET/PATCH …/{id}` | Lieferantenrechnungen (Liste mit Zählern, Erfassen, Kopfdaten) |
| `POST …/{id}/items`, `PATCH/DELETE …/items/{itemId}` | Rechnungspositionen |
| `POST …/{id}/submit`, `…/decision`, `…/reopen`, `…/cancel` | Abschließen, Abweichung freigeben/beanstanden, wieder bearbeiten, stornieren |
| `GET/POST /api/v1/suppliers/{id}/conditions` | Konditionen mit Bonusstand; Staffelpreis bzw. Bonusstufe anlegen |
| `POST /api/v1/suppliers/{id}/conditions/{conditionId}/end` | Kondition mit Begründung beenden |
| `GET /api/v1/supplier-ratings?from=&to=` | Lieferantenbewertung: Rangliste (`purchase.read`) |
| `GET /api/v1/supplier-ratings/{supplierId}?from=&to=` | Bewertung eines Lieferanten mit Auffälligkeiten und Monatsverlauf |

Alle Schemas stehen in der OpenAPI-Beschreibung (`/api/v1/openapi.json`, Version 0.16.0).

## Grenzen dieses Stands

- Konditionen wirken auf den Bestellpreis; Einstand und Kalkulation im Preismanagement rechnen weiter mit Listen-EK und nachgelagerten Konditionen % am Artikel. Boni werden angezeigt, aber noch nicht gebucht oder abgerechnet (DATEV folgt).
- Rechnungen werden manuell erfasst (keine XRechnung/ZUGFeRD-Einlesung) und noch nicht an die Buchhaltung (DATEV) übergeben; Gutschriften werden nicht gegen Rechnungen verrechnet. Eine Rechnung gehört zu genau einer Bestellung.
- Keine Prognose- oder Saisonverfahren; der Tagesbedarf ist ein einfacher Durchschnitt.
- Kein automatischer Versand des Bestellscheins (E-Mail/EDI folgt mit Phase 6).
- Die Lieferantenbewertung hat feste Gewichte und Notengrenzen (A46); sie sind noch nicht je Mandant einstellbar, und die Preisentwicklung fließt noch nicht ein.
