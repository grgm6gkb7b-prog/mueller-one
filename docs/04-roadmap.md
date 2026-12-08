# Entwicklungs-Roadmap

Jede Phase endet mit einer Abnahme anhand der Kriterien. Eine Funktion gilt erst als fertig, wenn Oberfläche,
serverseitige Logik, Persistenz, Validierung, Berechtigungsprüfung, Fehlerbehandlung, automatisierte Tests und
Dokumentation vorliegen.

| Phase | Inhalt | Status |
| --- | --- | --- |
| 0 | Architektur, Anforderungen, Datenmodell, Projektstruktur, Sicherheitskonzept, Entwicklungsumgebung | ✅ abgeschlossen (dieser Stand) |
| 1 | Authentifizierung, Benutzerrechte, Artikelstamm, Lieferanten, Standortstruktur, Artikelsuche, Import | 🟡 teilweise (Artikelstamm, Suche, Import, Rechte, Anmeldung fertig) |
| 2 | Preismanagement, Kalkulation, Preishistorie, Label Studio, Freigabeprozesse | ⏳ |
| 3 | Bestandsbuchungen, Warenbewegungen, Reservierungen, Wareneingang, Inventur | ⏳ |
| 4 | Einkauf, Bestellwesen, Disposition, Lieferantenprozesse | ⏳ |
| 5 | Sortiment, Kundenaufträge, Retouren, Flächenmanagement | ⏳ |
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
- [ ] Benutzer- und Rollenverwaltung in der Oberfläche, MFA (TOTP) für privilegierte Rollen
- [ ] Lieferantenstamm pflegen (Supplier Center), Standort-/Lagerplatzpflege
- [ ] Dokumente und Produktbilder hochladen
- [ ] Varianten, Ersatz- und Alternativartikel in der Oberfläche
- [ ] Lasttest Suche mit 500.000 Artikeln < 1 s (p95)

### Phase 2 – Preise
- [ ] Kalkulation EK → Einstandspreis → VK mit korrekt getrennter Handelsspanne und Kalkulationsaufschlag
- [ ] Zeitgesteuerte Preisänderung zum definierten Zeitpunkt (Test mit fester Uhr)
- [ ] Warnung bei negativer Marge und fehlendem EK, Freigabe nach Vier-Augen-Prinzip
- [ ] Preisschilddruck als PDF, Druckauftrag bei Preisänderung

### Phase 3 – Bestand
- [ ] Unveränderliches Stock Movement Ledger, Korrektur nur per Gegenbuchung
- [ ] Idempotenz: doppelte Nachricht → genau eine Buchung (Test)
- [ ] Gleichzeitige Buchungen auf denselben Artikel ohne verlorene Updates (Test)
- [ ] Wareneingang mit Teil-/Über-/Unterlieferung, Inventur mit Buchungssperre

### Phase 4 – Einkauf und Disposition
- [ ] Bestellworkflow mit Freigabe, Bestellvorschlag nach Bestellpunktverfahren, Rundung auf VE/MOQ

### Phase 5 – Sortiment und Kunden
- [ ] ABC/XYZ aus Absatzdaten, Kundenaufträge mit Reservierung, Retouren

### Phase 6 – Integration, BI, KI
- [ ] KPI-Katalog mit Formeln und Datenherkunft, Drill-down; EDI-Adapter; KI mit offengelegten Annahmen

### Phase 7 – Produktivsetzung
- [ ] Migration Wizard für alle Datenbereiche, Cutover-/Rollback-Konzept, Restore-Test, Penetrationstest, Lasttests
