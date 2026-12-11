# Flächenmanagement: Marktplan, Regale und Facings (Phase 5, vierter Teil)

Dieses Dokument beschreibt, wie MÜLLER ONE die Verkaufsfläche eines Marktes abbildet: welche Regale wo stehen,
welcher Artikel auf welchem Boden mit wie vielen Facings platziert ist und ob die Facings zum Absatz passen.
Vorläufige Vorgaben stehen in [00-annahmen-und-entscheidungen.md](00-annahmen-und-entscheidungen.md) (A38–A40).

## Begriffe

| Begriff | Bedeutung |
| --- | --- |
| Grundfläche | Breite × Tiefe der Verkaufsfläche eines Marktes in cm (optional) |
| Regal (Fixture) | Wandregal, Gondel, Kopfregal, Tisch/Schütte, Palettenplatz oder Außenfläche mit Regalnummer (je Markt eindeutig), Lage x/y in cm, Breite, Tiefe, Drehung 0° oder 90°, Anzahl Böden (1–12), optional Warengruppe und Lagerplatz |
| Platzierung | Artikel auf einem Boden eines Regals: Position von links, **Facings** (Frontansichten), Stück je Facing und optional Breite je Facing |
| Kapazität | Facings × Stück je Facing |
| Reichweite | Kapazität ÷ durchschnittlicher Tagesabsatz |

## Marktplan (Übersicht „Flächen und Regale“)

- Draufsicht aller Regale eines Marktes als Grafik; jedes Regal ist ein Link zur Regalseite. Farben: neutral,
  gelb bei Facing-Hinweisen, rot bei Überschneidung mit einem anderen Regal oder Lage außerhalb der Grundfläche.
- Kennzahlen: Regale, Frontmeter und Regalmeter (Frontbreite × Böden), platzierte Artikel, Facings, Hinweise, Artikel ohne Regalplatz und Umsatz je Frontmeter.
- **Facing-Hinweise** je Platzierung mit Absatz/Tag, Kapazität, Reichweite und Vorschlag:

| Hinweis | Regel |
| --- | --- |
| Zu wenige Facings | Reichweite unter 3 Tagen |
| Zu viele Facings | Reichweite über 60 Tagen und mehr als ein Facing |
| Kein Absatz | in den letzten 90 Tagen nichts verkauft |
| Nicht verkaufbar | Artikel gesperrt oder ausgelistet |

  Der Vorschlag rechnet Facings für eine Reichweite von 7 Tagen (aufgerundet, mindestens 1).
- **Verkauft, aber ohne Regalplatz:** Artikel mit Absatz in den letzten 90 Tagen, die in diesem Markt auf keinem
  Regal stehen, mit freiem Bestand.
- Regalliste mit Typ, Warengruppe, Böden, Platzierungen, Facings und **Umsatz je Regalmeter** (90 Tage).

## Regalseite

- Je Boden die Platzierungen von links nach rechts mit Facings × Stück = Kapazität, Absatz, Reichweite und Hinweis.
  Ist für alle Platzierungen eines Bodens eine Breite je Facing erfasst, zeigt die Seite die belegte Breite in
  Prozent und warnt bei Überbelegung.
- Steht ein Artikel auf mehreren Regalen, wird sein Absatz nach Facings auf die Platzierungen aufgeteilt.
- Artikel platzieren per Suche oder Barcode, Platzierung ändern oder „Vom Regal nehmen“.
- Ein Regal kann nur gelöscht werden, wenn nichts mehr darauf steht; sonst wird es deaktiviert.
- Die Artikelseite zeigt unter „Regalplätze“, wo der Artikel steht.

## Absatz

Grundlage ist der Absatz aus dem Bestandsbuch an den Lagerplätzen des Marktes (Verkäufe minus Kundenretouren,
ohne stornierte Buchungen), wie in der Sortimentsanalyse ([17-sortimentsanalyse.md](17-sortimentsanalyse.md)).
Umsatz wird mit dem heute gültigen Regalpreis brutto bewertet.

## Regeln und Schutz in der Datenbank

- `CHECK`: Grundfläche positiv, Geometrie (Breite/Tiefe ≥ 10 cm, Lage ≥ 0, Drehung 0/90), Böden 1–12,
  Facings 1–99, Stück je Facing ≥ 1.
- Trigger: Platzierung nur auf vorhandenem Boden und nur mit Artikeln desselben Mandanten; ein Regal wechselt nicht
  den Markt; Böden können nicht reduziert werden, solange darüber etwas steht.
- Ein Artikel steht je Regal und Boden höchstens einmal (eindeutiger Index). Ausgelistete Artikel werden nicht neu
  platziert.
- Regaländerungen mit optimistischer Sperre (`version`); jede Änderung an Regal, Platzierung und Grundfläche steht
  im Audit Log.

## Rechte

| Recht | Wer | Zweck |
| --- | --- | --- |
| `space.read` | Marktleitung, Stammdatenpflege, Einkauf, Lager, Verkauf | Marktplan, Regale und Hinweise einsehen |
| `space.manage` | Marktleitung, Einkauf | Regale anlegen, ändern, löschen; Artikel platzieren; Grundfläche pflegen |

## API

| Methode | Pfad | Zweck |
| --- | --- | --- |
| GET | `/api/v1/space?storeId=` | Übersicht mit Plan, Kennzahlen, Hinweisen und Artikeln ohne Regalplatz |
| POST | `/api/v1/space/fixtures` | Regal anlegen |
| GET/PUT/DELETE | `/api/v1/space/fixtures/{id}` | Regal mit Böden lesen, ändern, löschen |
| POST | `/api/v1/space/fixtures/{id}/placements` | Artikel platzieren |
| PUT/DELETE | `/api/v1/space/fixtures/{id}/placements/{placementId}` | Platzierung ändern bzw. entfernen |
| PUT | `/api/v1/space/stores/{storeId}/floor` | Grundfläche setzen |

## Grenzen und Ausblick

- Kein Planogramm-Editor mit Ziehen und Ablegen; Lage und Maße werden als Zahlen eingetragen.
- Keine Artikelmaße im Stamm: die Breite je Facing wird an der Platzierung erfasst.
- Keine Planogramm-Bilder für die Filiale und keine Höhen je Boden (Backlog B-SPC-10 bis B-SPC-12).
