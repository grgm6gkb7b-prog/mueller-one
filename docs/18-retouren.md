# Retouren: Kunden- und Lieferantenretouren (Phase 5, dritter Teil)

Dieses Dokument beschreibt, wie MÜLLER ONE zurückgegebene Ware von Kunden annimmt und Ware an Lieferanten
zurücksendet. Vorläufige Vorgaben stehen in [00-annahmen-und-entscheidungen.md](00-annahmen-und-entscheidungen.md)
(A34–A37).

## Kundenretoure (Infotheke)

Ablauf: **Retoure anlegen → Positionen erfassen → buchen.**

- Anlegen ohne Bezug (Laufkundschaft, optional mit Name oder Kunde aus dem Stamm) oder im Kundenauftrag über
  „Retoure erfassen“. Mit Auftragsbezug übernimmt die Retoure Kunde und Markt; der Auftrag muss ausgegebene Ware haben.
- Je Position: Artikel bzw. Auftragsposition, Menge, **Grund** (defekt, falscher Artikel, nicht benötigt/Umtausch,
  beschädigt, Rückruf, sonstiges), **Zustand** und Lagerplatz.
- Der Zustand bestimmt die Bestandsart der Einbuchung:

| Zustand | Bestandsart | Folge |
| --- | --- | --- |
| Einwandfrei, wieder verkaufbar | frei verfügbar | sofort wieder verkaufbar |
| Zu prüfen | gesperrt | nicht verkaufbar, bis jemand umbucht oder an den Lieferanten zurücksendet |
| Beschädigt | beschädigt | Abschrift oder Lieferantenretoure |

- **Erstattung** (brutto je Einheit): mit Auftragsbezug der Preis aus dem Auftrag nach Rabatt, sonst der heutige
  Regalpreis des Marktes; abweichend frei eintragbar. Ausgezahlt bzw. gutgeschrieben wird an der Kasse über die
  Retourennummer, je Retoure genau einmal (siehe [20-kasse.md](20-kasse.md)).
- **Mengenprüfung mit Auftragsbezug:** höchstens ausgegebene Menge minus bereits zurückgenommene Menge. Beim
  Erfassen zählen offene Entwürfe mit, beim Buchen (unter Sperre des Auftrags) nur gebuchte Retouren.
- **Buchen** erzeugt eine Buchung „Kundenretoure“ (`CUSTOMER_RETURN`, Quelle `CustomerReturn`) mit dem
  Idempotenzschlüssel `KR-POST:<id>`: Doppelklick oder Wiederholung bucht nicht doppelt. Danach ist die Retoure
  unveränderlich (Datenbank-Trigger). Laufende Inventuren sperren die Einbuchung wie jede andere Buchung.
- **Verwerfen** geht nur im Entwurf (mit Grund). Eine gebuchte Retoure wird nicht storniert: Ware, die doch nicht
  wieder verkauft wird, geht über Lieferantenretoure oder Abschrift aus dem Bestand.
- Kundenretouren mindern in der Sortimentsanalyse den Absatz (siehe [17-sortimentsanalyse.md](17-sortimentsanalyse.md)).

## Lieferantenretoure (Rücksendung)

Ablauf: **Rücksendung anlegen → Positionen erfassen → versenden (ausbuchen) → Gutschrift erfassen.**

- Anlegen mit Lieferant oder aus einem gebuchten Wareneingang (Link „Rücksendung erfassen“ im Wareneingang).
- Je Position: Artikel bzw. Wareneingangsposition, Menge, Grund, **Lagerplatz** und **Bestandsart**, aus der
  ausgebucht wird. Ohne Angabe: Platz des Wareneingangs bzw. Platz mit dem meisten Bestand; Bestandsart nach Grund
  (defekt/beschädigt → beschädigt, Rückruf → gesperrt, sonst frei verfügbar). Die Seite zeigt den Bestand am Platz.
- **Gutschriftswert** (netto je Einheit): aus der Bestellung, sonst Netto-EK des Lieferanten (Listenpreis minus
  Sofortrabatt); abweichend frei eintragbar.
- **Mengenprüfung mit Wareneingang:** höchstens gelieferte Menge (einwandfrei + beschädigt, ohne Zurückweisungen)
  minus bereits zurückgesendete Menge.
- **Versenden** bucht „Lieferantenretoure“ (`SUPPLIER_RETURN`, Quelle `SupplierReturn`, Schlüssel `LR-SHIP:<id>`)
  ab; es geht nur vorhandener Bestand zurück (strenge Prüfung, unabhängig von der Regel für negativen Bestand).
  Danach sind Positionen unveränderlich; RMA-Nummer und Hinweis bleiben änderbar.
- **Gutschrift erfassen:** Gutschriftsnummer und Betrag netto; die Abweichung zum erwarteten Wert steht am Beleg
  und im Protokoll. Die Übersicht zeigt offene Gutschriften und markiert Sendungen, die seit mehr als 30 Tagen auf
  ihre Gutschrift warten.
- **Verwerfen** geht nur im Entwurf. Schickt der Lieferant Ware zurück, wird sie als Wareneingang erfasst.
- Ein Wareneingang, zu dem es nicht verworfene Rücksendungen gibt, kann nicht mehr storniert werden.

## Belege (PDF)

- **Retourenbeleg:** Kunde, Auftrag, Positionen mit Grund, Zustand und Erstattung brutto, Unterschriftsfelder.
- **Rücksendeschein:** Lieferant, RMA, Lieferschein, Positionen mit Lieferanten-Artikelnummer, Grund und
  erwarteter Gutschrift netto, Übergabe an die Spedition.

## Datenmodell

`customer_returns`/`customer_return_items` und `supplier_returns`/`supplier_return_items` (siehe
[03-datenmodell.md](03-datenmodell.md)). `CHECK`-Constraints halten Status und Zeitstempel konsistent
(gebucht ⇔ Buchungszeitpunkt und Buchung, versendet ⇔ Versand und Buchung, gutgeschrieben ⇔ Betrag), Mengen > 0,
Preise ≥ 0. Trigger erlauben nur die Statuswechsel Entwurf → gebucht/verworfen bzw. Entwurf → versendet/verworfen
und versendet → gutgeschrieben, verbieten Löschen und Positionsänderungen außerhalb des Entwurfs.

## Rechte

| Recht | Bedeutung |
| --- | --- |
| `return.read` | Retouren einsehen, Belege drucken |
| `return.customer` | Kundenretouren erfassen, buchen, verwerfen |
| `return.supplier` | Lieferantenretouren erfassen, versenden, Gutschrift erfassen, verwerfen |

Verkauf nimmt Kundenretouren an, Einkauf sendet an Lieferanten zurück, das Lager darf beides.

## REST-API

`/api/v1/customer-returns` und `/api/v1/supplier-returns` mit `…/{id}`, `…/{id}/items`, `…/{id}/items/{itemId}`,
`…/{id}/cancel`, `…/{id}/pdf` sowie `customer-returns/{id}/post`, `supplier-returns/{id}/ship` und
`supplier-returns/{id}/credit`. Beschreibung in `/api/v1/openapi.json` (Version 0.7.0).

## Offen

- Bezug der Retoure auf den ursprünglichen Kassenbon (Bonnummer erfassen und Menge prüfen).
- Umbuchung „gesperrt → frei“ nach Prüfung direkt aus der Retoure (heute über die Bestandsbuchung).
- Gutschrift mit Rechnungsprüfung bzw. Buchhaltung abgleichen (DATEV, Phase 6).
