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

## Rechte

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
| `GET/PUT /api/v1/purchasing/settings` | Einkaufsregeln |

Alle Schemas stehen in der OpenAPI-Beschreibung (`/api/v1/openapi.json`, Version 0.4.0).

## Grenzen dieses Stands

- Keine Staffelpreise, Boni oder befristeten Konditionen (B-SUP-03); der EK kommt aus Listen-EK und Rabatt je Artikel.
- Keine Rechnungsprüfung (Abgleich Bestellung ↔ Wareneingang ↔ Rechnung), keine Lieferantenretoure aus der Bestellung.
- Keine Prognose- oder Saisonverfahren; der Tagesbedarf ist ein einfacher Durchschnitt.
- Kein automatischer Versand des Bestellscheins (E-Mail/EDI folgt mit Phase 6).
- Keine Lieferantenbewertung; bestätigter Termin und Buchungszeitpunkt der Wareneingänge werden aber schon gespeichert, sodass die Termintreue später ausgewertet werden kann.
