# Kasse mit TSE (Phase 5, Entscheidung E1)

Entschieden am 11.12.2026 (E1): MÜLLER ONE bekommt eine **eigene Kasse** mit einer zertifizierten **Cloud-TSE**
statt der Anbindung eines fremden Kassensystems. Artikel, Preise, Bestand, Kundenaufträge und Retouren bleiben so
in einem System. Vorgaben: A41–A44 in [00-annahmen-und-entscheidungen.md](00-annahmen-und-entscheidungen.md).

## Ablauf an der Kasse

**Kasse öffnen → kassieren → Tagesabschluss (Z-Bon).**

1. **Öffnen:** Wechselgeld zählen und eintragen. Damit beginnt eine Schicht (je Kasse höchstens eine).
2. **Erfassen** (ein Eingabefeld, drei Arten):
   - **Artikel:** Barcode scannen oder Artikelnummer eingeben, Menge mit `3*4006381333931`. Preis = gültiger
     Verkaufspreis des Marktes (Marktliste vor zentraler Liste). Gleicher Artikel erhöht die Menge. Menge und
     Rabatt (%) sind je Position änderbar. Gesperrte, nicht freigegebene und Artikel ohne Preis werden abgewiesen.
   - **Kundenauftrag:** Auftragsnummer eingeben. Der offene Betrag kommt **je Steuersatz** auf den Bon.
   - **Retoure:** Nummer einer gebuchten Kundenretoure eingeben. Die Erstattung kommt negativ auf den Bon.
3. **Bezahlen:** bar (mit „gegeben“ und Rückgeld, Schnellbeträge) oder Karte (am Terminal zahlen, dann
   bestätigen). Ein negativer Bon wird bar oder auf die Karte ausgezahlt. Die Zahlungen müssen den Bon genau decken.
4. **Bon:** PDF im Bondruckerformat (80 mm) mit allen TSE-Daten und QR-Code.
5. **Abbrechen:** Ein offener Bon kann mit Grund abgebrochen werden. Er behält seine Nummer und wird in der TSE
   als Abbruch protokolliert; nichts wird gebucht.
6. **Einlage / Entnahme** (z. B. Wechselgeld nachlegen, Bankeinzahlung): eigener, signierter Beleg. Eine Entnahme
   ist höchstens bis zum Soll-Bestand möglich.
7. **Tagesabschluss:** X-Bon jederzeit als Zwischenstand. Beim Z-Bon wird das gezählte Bargeld eingetragen; das
   System hält Soll, Ist und Differenz fest. Ein Bon in Erfassung verhindert den Abschluss. Danach ist die Schicht
   unveränderlich, für den nächsten Verkauf wird die Kasse neu geöffnet.

Soll-Bestand Bargeld = Wechselgeld + Barzahlungen − Barauszahlungen + Einlagen − Entnahmen.

## Zusammenspiel mit Bestand, Aufträgen und Retouren

| Bonposition | Bestand | Regel |
| --- | --- | --- |
| Artikel | Verkaufsbuchung `SALE` (Quelle `PosReceipt`, Schlüssel `POS-SALE:<Bon>`) beim Abschluss | aus dem Standardlagerplatz im Markt, sonst Lagerplatz der Kasse; negativer Bestand nach Bestandsregel (A16) |
| Kundenauftrag | keine Buchung | Ware bucht nur die Ausgabe (A28). Betrag = Auftragswert − bereits bezahlt, je Steuersatz. Nach Abschluss mit Rest bzw. Storno ist nur der ausgegebene Teil geschuldet, Überzahlungen werden zurückgezahlt |
| Retoure | keine Buchung | Ware ist mit der Retoure schon eingebucht (A34). Jede Retourenposition wird höchstens einmal erstattet (eindeutiger Index; ein abgebrochener Bon gibt den Anspruch frei) |

- **Doppelte Zahlung:** Beim Abschluss wird der offene Betrag jedes Auftrags unter Sperre neu berechnet. Hat eine
  andere Kasse inzwischen bezahlt, wird der Bon mit 409 abgewiesen.
- **Doppelklick:** Abschluss ist idempotent; die Wiederholung liefert den fertigen Bon.
- **Kein Storno abgeschlossener Bons:** Zurückgebrachte Ware wird als Kundenretoure erfasst und an der Kasse erstattet.
- Der Auftrag zeigt den Zahlungsstand (Auftragswert, bezahlt, offen bzw. Rückzahlung) mit Links auf die Bons.

## TSE (KassenSichV)

Jeder Bon ist ein TSE-Vorgang: Start beim ersten Erfassen, Ende beim Abschluss bzw. Abbruch. Prozessdaten nach
DSFinV-K „Kassenbeleg-V1“ (`Beleg^19 %_7 %_10,7 %_5,5 %_0 %^Betrag:Bar_Betrag:Unbar`, Abbruch `AVBelegabbruch`,
Einlage/Entnahme und Wechselgeld `AVTransfer`, Kassendifferenz `AVSonstiger`). Wechselgeld beim Öffnen und
eine Kassendifferenz beim Tagesabschluss sind eigene, signierte Vorgänge mit Bonnummer. Der Bon zeigt Transaktionsnummer, Start und Ende, Signaturzähler, Seriennummern
von TSE und Kasse, Signatur und den QR-Code (DSFinV-K Anhang I).

| Betrieb | Einstellung | Bon |
| --- | --- | --- |
| **Simulation** (Standard: Entwicklung, Test, Schulung) | `TSE_PROVIDER` leer oder `simulation` | „TRAININGSBELEG – TSE-Simulation. Kein gültiger Kassenbeleg.“ |
| **fiskaly SIGN DE** (Cloud-TSE) | `TSE_PROVIDER=fiskaly`, `FISKALY_API_KEY`, `FISKALY_API_SECRET`, `FISKALY_TSS_ID` (optional `FISKALY_BASE_URL`) | gültiger Beleg |

**Ausfall:** Ist die TSE nicht erreichbar, wird weiter kassiert. Der Bon trägt „Sicherungseinrichtung
ausgefallen“, Bonjournal und Z-Bon zählen die Bons ohne Signatur.

### Schritte zum Echtbetrieb

1. fiskaly-Konto anlegen, TSS erstellen und initialisieren, für jede Kasse einen Client mit der **TSE-Client-ID**
   aus *Kasse → Kassen* anlegen.
2. Umgebungsvariablen setzen (siehe oben), Kasse testen. Der fiskaly-Adapter ist gegen eine nachgebildete API
   getestet, **noch nicht gegen die fiskaly-Sandbox**.
3. Kassen und TSE über ELSTER beim Finanzamt melden (Mitteilungspflicht nach § 146a Abs. 4 AO).
4. Verfahrensdokumentation und die Annahmen des DSFinV-K-Exports ([22-dsfinvk.md](22-dsfinvk.md)) mit der Steuerberatung klären (E10).

## Datenmodell

`cash_registers`, `cash_shifts`, `pos_receipts`, `pos_receipt_lines`, `pos_payments` (Migration
`pos_cash_register`). Bonnummern je Kasse fortlaufend (`K1-000001`), Z-Nummern je Kasse fortlaufend.
Datenbankregeln: je Kasse eine offene Schicht und ein offener Bon; Bons, Positionen, Zahlungen und Schichten
werden nie gelöscht; abgeschlossene oder abgebrochene Bons sind unveränderlich (nur die TSE-Daten werden
nachgetragen, solange die Signatur aussteht); geschlossene Schichten sind unveränderlich; `CHECK` auf Status,
Beträge und Positionsarten.

## Rechte

| Recht | Bedeutung | Rollen |
| --- | --- | --- |
| `pos.read` | Bons, Schichten, Tagesabschlüsse einsehen | Administration, Marktleitung, Verkauf |
| `pos.sell` | Kasse öffnen, kassieren, Aufträge und Retouren abrechnen, Einlage/Entnahme, Tagesabschluss | Administration, Marktleitung, Verkauf |
| `pos.manage` | Kassen anlegen, aktivieren, deaktivieren; Unternehmensdaten | Administration, Marktleitung |
| `pos.export` | DSFinV-K-Export | Administration, Marktleitung |

## Oberfläche und REST-API

Seiten: *Kasse* (`/pos`), *Bonjournal*, *Tagesabschlüsse*, *Kassen*, *DSFinV-K*. REST unter `/api/v1/pos/…`
(Kassen, Schichten, Bons, Positionen, Abschluss, Abbruch, Einlage/Entnahme, PDFs), beschrieben in
`/api/v1/openapi.json` (Version 0.11.0).

## Offen

- Echte Cloud-TSE einrichten und den fiskaly-Adapter gegen die Sandbox prüfen; Meldung über ELSTER.
- Kartenterminal (ZVT/OPI), Bondrucker und Kassenschublade direkt ansteuern (heute PDF und Bestätigung).
- Anzahlungen und Rechnungen für Gewerbekunden, Bonbezug bei Retouren.
- Gemischte Zahlung (bar + Karte) in der Oberfläche (die API kann es bereits).
