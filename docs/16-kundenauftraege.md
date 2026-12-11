# Kunden, Angebote und Kundenaufträge (Phase 5, erster Teil)

Dieses Dokument beschreibt, wie in MÜLLER ONE Kunden gepflegt, Angebote geschrieben, Kundenaufträge bestätigt,
Ware reserviert oder beim Lieferanten bestellt und an den Kunden ausgegeben wird. Vorläufige Vorgaben stehen in
[00-annahmen-und-entscheidungen.md](00-annahmen-und-entscheidungen.md) (A25–A30, E1, E10).

## Überblick: der Weg eines Auftrags

```
Angebot ──────────────┐
  │ annehmen          │ verwerfen
  ▼                   ▼
Auftrag in Erfassung ──► Storniert
  │ bestätigen (reserviert freien Bestand)
  ▼
Bestätigt, wartet auf Ware ◄──► Abhol- bzw. lieferbereit ──► Teilweise ausgegeben ──► Vollständig ausgegeben
  │  Fehlware beim Lieferanten       ▲  alles reserviert          │  Rest stornieren
  │  bestellen, Wareneingang ────────┘                            ▼
  └──► zur Bearbeitung öffnen / stornieren                  Abgeschlossen (Rest storniert)
```

| Status | Bedeutung | Wer |
| --- | --- | --- |
| Angebot | Positionen und Preise änderbar, nichts reserviert, Gültigkeit (Standard 14 Tage) | Verkauf |
| Auftrag in Erfassung | wie Angebot, aber schon als Auftrag angelegt | Verkauf |
| Bestätigt, wartet auf Ware | bestätigt; mindestens eine Position ist noch nicht vollständig reserviert | Verkauf, Einkauf |
| Abhol- bzw. lieferbereit | alle offenen Mengen sind reserviert | Lager, Verkauf |
| Teilweise ausgegeben | ein Teil ist an den Kunden ausgegeben | Lager, Verkauf |
| Vollständig ausgegeben | alles ausgegeben | – |
| Abgeschlossen (Rest storniert) | nach Teilausgabe bewusst geschlossen, mit Grund | Verkauf |
| Storniert | ohne Ausgabe storniert bzw. Angebot verworfen, mit Grund | Verkauf |

Die erlaubten Statuswechsel prüft zusätzlich der Datenbank-Trigger `mueller_customer_order_guard`. Aufträge werden
nie gelöscht. Positionen sind nur im Angebot bzw. in der Erfassung änderbar (Trigger
`mueller_customer_order_item_guard`), danach ändert sich nur die ausgegebene Menge, die nie größer als die
Auftragsmenge sein kann (CHECK-Constraint). Der Kunde ist ab der Bestätigung unveränderlich. Belegnummern sind
lückenlos: `KA-2026-00001` (Angebote und Aufträge teilen einen Nummernkreis, damit ein angenommenes Angebot seine
Nummer behält).

## Preise

- Ohne Angabe übernimmt eine Position den **aktuellen Verkaufspreis** (Preisliste des Marktes, sonst zentral) als
  Bruttopreis je Basiseinheit, dazu den Steuersatz des Artikels. Artikel ohne gültigen Verkaufspreis brauchen einen
  manuellen Preis.
- Je Position sind ein abweichender Preis und ein Rabatt in Prozent (0–100, zwei Nachkommastellen) möglich.
  Liegt der effektive Preis unter dem Regalpreis, zeigt die Position den Hinweis „unter Regalpreis“.
- Die Positionssumme ist Menge × Preis × (1 − Rabatt), kaufmännisch auf Cent gerundet. Netto und MwSt werden je
  Steuersatz aus der Bruttosumme der Gruppe gerechnet (wie auf einer Kassenquittung), nicht je Position.
- Gesperrte oder ausgelistete Artikel können nicht neu aufgenommen werden; Auslaufartikel bekommen einen Hinweis.
- Bei einem abgelaufenen Angebot weist der Beleg vor der Annahme darauf hin, die Preise zu prüfen.

## Reservierung

- **Bestätigen** reserviert freien Bestand des Marktes. Vergeben wird zuerst der Standardlagerplatz des Artikels,
  dann der Platz mit dem größten freien Bestand. Reicht der Bestand nicht, wird reserviert, was frei ist; der Rest
  bleibt als Fehlmenge offen.
- Die Reservierung bucht im Bestandsbuch von *frei* nach *reserviert* (Quelle „Kundenauftrag“) und legt je
  Lagerplatz eine Reservierung mit Bezug zum Auftrag an. Sie läuft nicht ab.
- Gleichzeitige Bestätigungen für knappe Ware sperren die Bestandszeilen in derselben Reihenfolge wie das
  Bestandsbuch. So wird nie mehr reserviert als frei ist; ein Auftrag, dessen Reservierung scheitert, bleibt in
  Erfassung und kann erneut bestätigt werden.
- **Freien Bestand reservieren** holt Fehlmengen nach, sobald wieder Ware frei ist (z. B. nach einer Umlagerung).
- Reservierungen aus Aufträgen erscheinen in der allgemeinen Reservierungsliste mit Link zum Auftrag; ausgeben
  oder auflösen lassen sie sich nur über den Auftrag.
- **Zur Bearbeitung öffnen** (nur ohne Ausgabe) und **Stornieren** lösen alle Reservierungen wieder auf.

## Fehlware beim Lieferanten bestellen

Wer zusätzlich das Recht `purchase.order` hat, kann für Positionen mit Fehlmenge direkt Bestellentwürfe anlegen:
je Vorzugslieferant ein Entwurf mit Bestellart „Kundenbestellung“, Bezug zum Auftrag, Liefermenge = Fehlmenge
abzüglich bereits bestellter Menge und Netto-EK aus den Lieferantenkonditionen. Der Entwurf durchläuft danach den
normalen Einkaufsweg (Freigabe ab Schwelle, Bestellschein, Wareneingang).

- Beim **Wareneingang** gegen eine Kundenbestellung reserviert das System die gelieferte Menge sofort für den
  Auftrag (höchstens die Fehlmenge, auf den Lagerplätzen des Wareneingangs). Ein Überschuss bleibt frei.
- Ein **Storno des Wareneingangs** löst diese Reservierungen in derselben Transaktion wieder auf.
- Kundenbestellungen zählen **nicht als Zulauf** im Bestellvorschlag und blockieren dort keine Artikel: Die Ware
  ist schon verkauft.
- Wird ein Auftrag storniert, bleiben seine Bestellungen bestehen; Auftrag und Bestellung zeigen dazu einen
  Hinweis, damit der Einkauf entscheidet, ob er beim Lieferanten storniert.

## Ausgabe an den Kunden

- **Ware ausgeben** (Recht `order.fulfill`, z. B. Lager oder Verkauf) bucht je Position die ausgegebene Menge als
  Verkauf aus dem reservierten Bestand. Vorbelegt ist die reservierte Menge; Teilausgaben sind möglich.
- Ist nicht genug reserviert, wird der Rest im selben Schritt aus freiem Bestand reserviert und ausgegeben; ohne
  freien Bestand wird die Ausgabe abgewiesen.
- Die Ausgabe ist idempotent: Ein Doppelklick oder eine Wiederholung mit demselben Schlüssel bucht nicht doppelt.
- Nach der Ausgabe setzt das System den Status (teilweise bzw. vollständig ausgegeben). Ein Rest kann mit Grund
  storniert werden.
- **Bezahlung an der Kasse (A28, E1):** An der Kasse wird die Auftragsnummer eingegeben; der offene Betrag
  kommt je Steuersatz auf den Bon, ohne Bestandsbuchung. Die Ware bucht nur die Ausgabe. Der Zahlungsstand
  (bezahlt, offen, Rückzahlung nach Storno) steht im Auftrag. Siehe [20-kasse.md](20-kasse.md).

## Belege (PDF)

| Beleg | Wann | Inhalt |
| --- | --- | --- |
| Angebot | Status Angebot | Positionen mit Preisen, Rabatten, MwSt je Steuersatz, Gültigkeit |
| Auftragsbestätigung | ab Bestätigung | wie Angebot, mit Wunschtermin und Abholung bzw. Lieferanschrift |
| Kommissionier- und Abholschein | offener, bestätigter Auftrag | offene Mengen, reservierte Lagerplätze, Abhakspalte, Unterschriften |

## Kunden (Customer Center)

Privat- und Gewerbekunden mit Kundennummer (`KD-00001`, automatisch), Name bzw. Firma, Ansprechpartner, Telefon,
E-Mail, Anschrift, Land und USt-IdNr. (nur Gewerbe, Format geprüft). Kunden werden nicht gelöscht, sondern
deaktiviert; mit offenen Angeboten oder Aufträgen ist das nicht möglich. Änderungen sind per Versionsnummer gegen
gleichzeitiges Überschreiben geschützt und stehen feldweise in der Änderungshistorie. Im Auftrag kann ein Kunde
gesucht (Name, Nummer, Telefon, Ort) oder direkt neu angelegt werden.

**Datenschutz:** Es werden nur Angaben gespeichert, die für Angebot, Auftrag, Abholung oder Lieferung nötig sind.
Ein Lösch- bzw. Anonymisierungskonzept für Kundendaten ist Teil der offenen Entscheidung E10.

## Rechte

| Recht | Bedeutung | Rollen |
| --- | --- | --- |
| `customer.read` | Kunden anzeigen | Administration, Marktleitung, Verkauf, Einkauf, Lager |
| `customer.manage` | Kunden anlegen, ändern, deaktivieren | Administration, Marktleitung, Verkauf |
| `order.read` | Angebote und Aufträge einsehen, Belege drucken | Administration, Marktleitung, Verkauf, Einkauf, Lager |
| `order.manage` | Angebote und Aufträge anlegen, ändern, bestätigen, reservieren, stornieren | Administration, Marktleitung, Verkauf |
| `order.fulfill` | Ware an den Kunden ausgeben | Administration, Marktleitung, Verkauf, Lager |

Fehlware bestellen braucht zusätzlich `purchase.order` (Einkauf, Marktleitung). Der Verkauf kann deshalb Fehlmengen
sehen, aber nicht selbst beim Lieferanten bestellen.

## REST-API

| Methode und Pfad | Zweck |
| --- | --- |
| `GET/POST /api/v1/customers`, `GET/PATCH /api/v1/customers/{id}` | Kunden |
| `GET/POST /api/v1/customer-orders`, `GET/PATCH /api/v1/customer-orders/{id}` | Angebote und Aufträge (Liste mit Filtern und Zählern) |
| `POST /api/v1/customer-orders/{id}/items`, `PATCH/DELETE …/items/{itemId}` | Positionen |
| `POST …/confirm`, `…/reserve`, `…/reopen`, `…/cancel` | Statuswechsel und Reservierung |
| `POST …/handover` | Ausgabe (idempotent, Header `Idempotency-Key` oder Feld `idempotencyKey`) |
| `POST …/procure` | Fehlware beim Lieferanten bestellen |
| `GET …/pdf?type=quote\|confirmation\|pickup` | Belege |

Alle Schemas stehen in der OpenAPI-Beschreibung (`/api/v1/openapi.json`, Version 0.5.0).

## Grenzen dieses Stands

- Keine Teilanzahlung und keine Rechnung; an der Kasse wird immer der ganze offene Betrag bezahlt. Gewerbekunden ohne
  Kundenkonto, Kreditlimit oder Rechnungskauf.
- Keine Online-Bestellungen (Click & Collect) und keine automatische Benachrichtigung des Kunden; die
  Abholbereitschaft zeigt das System, angerufen wird manuell.
- Keine Liefertourenplanung; Lieferung ist nur ein Merkmal mit Anschrift.
- Kundenretouren, Sortimentssteuerung (ABC/XYZ) und Flächenmanagement aus Phase 5 folgen in eigenen Schritten.
- Ein Auftrag gehört zu einem Markt; Ware aus anderen Märkten wird nicht automatisch umgelagert.
