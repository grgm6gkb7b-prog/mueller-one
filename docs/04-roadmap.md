# Entwicklungs-Roadmap

Jede Phase endet mit einer Abnahme anhand der Kriterien. Eine Funktion gilt erst als fertig, wenn Oberfläche,
serverseitige Logik, Persistenz, Validierung, Berechtigungsprüfung, Fehlerbehandlung, automatisierte Tests und
Dokumentation vorliegen.

| Phase | Inhalt | Status |
| --- | --- | --- |
| 0 | Architektur, Anforderungen, Datenmodell, Projektstruktur, Sicherheitskonzept, Entwicklungsumgebung | ✅ abgeschlossen (dieser Stand) |
| 1 | Authentifizierung, Benutzerrechte, Artikelstamm, Lieferanten, Standortstruktur, Artikelsuche, Import | 🟡 teilweise (Artikelstamm, Suche, Import, Rechte, Anmeldung, Lieferantenstamm, Benutzerverwaltung und MFA fertig; Standortpflege, Dokumente und Lasttest offen) |
| 2 | Preismanagement, Kalkulation, Preishistorie, Label Studio, Freigabeprozesse | ✅ abgeschlossen (Kasse nur Test-CSV) |
| 3 | Bestandsbuchungen, Warenbewegungen, Reservierungen, Wareneingang, Inventur | ✅ abgeschlossen (Lieferschein-Upload wartet auf E7) |
| 4 | Einkauf, Bestellwesen, Disposition, Lieferantenprozesse | ✅ abgeschlossen (ohne Konditionsstaffeln und elektronischen Versand) |
| 5 | Sortiment, Kundenaufträge, Retouren, Flächenmanagement, Kasse | 🟡 weitgehend (alles fertig inkl. Kasse mit TSE-Schnittstelle; echte Cloud-TSE, Kartenterminal und Online-Bestellungen offen) |
| 6 | Schnittstellen, Business Intelligence, Prozessautomatisierung, KI | ⏳ |
| 7 | Migration, Sicherheits- und Lasttests, Parallelbetrieb, produktive Freigabe | ⏳ |

## Abnahmekriterien

### Phase 0 – Grundlagen ✅
- [x] Dokumentation unter `/docs` (Architektur, Domänen, ER-Diagramm, Roadmap, Rechte, Risiken, Backlog, Sicherheit)
- [x] Docker-basierte Entwicklungsumgebung startet mit einem Befehl (`docker compose up -d db`)
- [x] Versionierte Migrationen laufen auf leerer Datenbank fehlerfrei durch
- [x] Build, Lint, Typprüfung und Tests laufen grün

### Phase 1 – Stammdaten und Zugang
- [x] Anmeldung mit E-Mail/Passwort, keine Selbstregistrierung, Rate Limiting
- [x] Serverseitige Rechteprüfung in jeder Service-Funktion, Mandantentrennung getestet
- [x] Artikel anlegen, bearbeiten, suchen (inkl. Barcode), importieren (CSV/XLSX), exportieren
- [x] Änderungshistorie mit Vorher/Nachher, unveränderlich
- [x] Data Quality Score
- [x] Benutzerverwaltung in der Oberfläche (anlegen, Rollen, sperren, Passwort- und MFA-Reset), MFA (TOTP) mit Pflicht je Rolle (E9), Startpasswort-Wechsel, Änderungsverlauf
- [x] Lieferantenstamm pflegen (Supplier Center), Standort-/Lagerplatzpflege (Märkte und Lager anlegen, Lagerplätze anlegen und sperren)
- [x] Anschrift und Status von Märkten und Lagern ändern, Lagerplätze in Serie anlegen
- [ ] Dokumente und Produktbilder hochladen
- [x] Varianten, Ersatz-, Alternativ- und Zubehörartikel in der Oberfläche, Vorschläge an Kasse und Auftrag
- [ ] Lasttest Suche mit 500.000 Artikeln < 1 s (p95)

### Phase 2 – Preise
- [x] Kalkulation EK → Einstandspreis → VK mit korrekt getrennter Handelsspanne und Kalkulationsaufschlag
- [x] Zeitgesteuerte Preisänderung zum definierten Zeitpunkt (Test mit fester Uhr)
- [x] Warnung bei negativer Marge und fehlendem EK, Freigabe nach Vier-Augen-Prinzip
- [x] Preisschilddruck als PDF, Druckauftrag bei Preisänderung
- [x] Kasse liest Preise direkt (E1 entschieden: eigene Kasse); CSV-Test-Adapter nur noch für Fremdsysteme
- [ ] Anbindung elektronischer Preisschilder (wartet auf E11; Schnittstelle vorbereitet)

Details: [13-preismanagement.md](13-preismanagement.md)

### Phase 3 – Bestand
- [x] Unveränderliches Stock Movement Ledger, Korrektur nur per Gegenbuchung
- [x] Idempotenz: doppelte Nachricht → genau eine Buchung (Test, auch parallel)
- [x] Gleichzeitige Buchungen auf denselben Artikel ohne verlorene Updates (Test)
- [x] Wareneingang mit Teil-/Über-/Unter-/Falschlieferung und Beschädigung, Preisschilder und Einräumaufgaben automatisch
- [x] Inventur mit Stichtag, Blindzählung, Nachzählung, Buchungssperre und Vier-Augen-Prinzip ab Schwellenwert
- [x] Reservierungen mit Ablaufdatum
- [x] Abgleich Wareneingang ↔ Bestellung (Phase 4); Rechnungsprüfung siehe Phase 4
- [ ] Lieferschein-Foto/-PDF hochladen (wartet auf E7, Dokumentenablage)
- [x] Offene Bestellmenge / Zulauf (Phase 4)

Details: [14-bestand-wareneingang-inventur.md](14-bestand-wareneingang-inventur.md)

### Phase 4 – Einkauf und Disposition
- [x] Lieferantenstamm (Supplier Center) mit Konditionen, Lieferzeit, Deaktivierung und Änderungshistorie
- [x] Bestellworkflow mit Statusprüfung in der Datenbank, Vier-Augen-Freigabe ab Wertgrenze (auch per CHECK-Constraint)
- [x] Bestellvorschlag nach Bestellpunktverfahren mit Zulauf, Absatz und Lieferzeit; Rundung auf VE/MOQ; Übernahme je Lieferant
- [x] Bestellung in Einkaufseinheiten mit Umrechnung, Netto-EK aus Konditionen, Bestellschein als PDF
- [x] Wareneingang gegen Bestellung: offene Mengen als Soll, Teillieferungen und Rückstände, Storno nimmt Menge zurück
- [x] Zulauf je Artikel in der Bestandsansicht
- [x] Konditionsstaffeln, Boni, befristete EK (B-SUP-03): Preisfindung in Bestellung und Vorschlag, Bonusstand
- [x] Rechnungsprüfung (Bestellung ↔ Wareneingang ↔ Rechnung) mit Preistoleranz, Vier-Augen-Freigabe von Abweichungen und Beanstandung
- [ ] Übergabe freigegebener Rechnungen an die Buchhaltung (DATEV), Gutschriften gegen Rechnungen verrechnen
- [ ] Elektronischer Versand (E-Mail, EDI ORDERS) – Phase 6
- [x] Lieferantenbewertung (B-SUP-04): Rangliste, Note, Auffälligkeiten bis zum Beleg, Monatsverlauf

Details: [15-einkauf-bestellwesen.md](15-einkauf-bestellwesen.md)

### Phase 5 – Sortiment und Kunden
- [x] Kundenstamm (Customer Center) mit Privat- und Gewerbekunden, Deaktivierung und Änderungshistorie
- [x] Angebote und Kundenaufträge mit Regalpreis, Rabatt, MwSt je Steuersatz und PDF (Angebot, Auftragsbestätigung, Abholschein)
- [x] Kundenaufträge mit Reservierung aus freiem Bestand, ohne Überreservierung bei gleichzeitiger Bestätigung (getestet)
- [x] Fehlware als Kundenbestellung beim Lieferanten; Reservierung beim Wareneingang, Auflösung beim Storno
- [x] Teil- und Komplettausgabe mit idempotenter Verkaufsbuchung, Statusprüfung in der Datenbank
- [x] ABC/XYZ aus Absatzdaten mit Matrix, Langsamdreher und protokollierter Übernahme in den Artikelstamm
- [x] Kunden- und Lieferantenretouren mit Einbuchung je Zustand, Ausbuchung beim Versand, Gutschrift und Belegen
- [x] Flächenmanagement mit Marktplan, Regalen, Facings und Hinweisen aus dem Absatz
- [x] Kasse (E1): Scannen, Bar/Karte mit Rückgeld, Bon-PDF mit TSE-Daten und QR-Code, Verkaufsbuchung, Abbruch, Einlage/Entnahme, X-/Z-Bon mit Kassendifferenz
- [x] Bezahlung von Kundenaufträgen ohne doppelte Bestandsbuchung, Rückzahlung nach Storno, Zahlungsstand im Auftrag
- [x] Erstattung gebuchter Kundenretouren genau einmal (auch per Datenbankindex)
- [ ] Echte Cloud-TSE (fiskaly-Zugang einrichten, Adapter gegen die Sandbox prüfen), Meldung der Kassen über ELSTER
- [x] DSFinV-K-Export (Version 2.4) mit Unternehmensdaten; Wechselgeld und Kassendifferenz als signierte Vorgänge
- [ ] Kartenterminal (ZVT/OPI), Bondrucker/Schublade
- [ ] Online-Bestellungen

Details: [16-kundenauftraege.md](16-kundenauftraege.md), [17-sortimentsanalyse.md](17-sortimentsanalyse.md), [18-retouren.md](18-retouren.md), [19-flaechenmanagement.md](19-flaechenmanagement.md), [20-kasse.md](20-kasse.md), [22-dsfinvk.md](22-dsfinvk.md)

### Phase 6 – Integration, BI, KI
- [x] KPI-Katalog mit Formeln und Datenherkunft, Drill-down bis zum Beleg (15 Kennzahlen aus Kasse, Bestand, Einkauf, Kundenaufträgen)
- [ ] Vorberechnete Tagesverdichtung für lange Zeiträume, Export der Kennzahlen, eigene Dashboards
- [ ] EDI-Adapter; KI mit offengelegten Annahmen

Details: [23-business-intelligence.md](23-business-intelligence.md)

### Phase 7 – Produktivsetzung
- [ ] Migration Wizard für alle Datenbereiche, Cutover-/Rollback-Konzept, Restore-Test, Penetrationstest, Lasttests
