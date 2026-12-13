# MÜLLER ONE – Projektdokumentation

MÜLLER ONE ist eine modulare Warenwirtschaft für Bau-, Garten- und Fachmärkte. Diese Dokumentation beschreibt den
Stand nach Phase 4 (Artikelstamm, Preise und Etiketten, Bestand, Wareneingang und Inventur, Einkauf und Bestellwesen).

| Nr. | Dokument | Inhalt |
| --- | --- | --- |
| 00 | [Annahmen und offene Entscheidungen](00-annahmen-und-entscheidungen.md) | Was angenommen wurde und was fachlich zu klären ist |
| 01 | [Ausgangslage](01-ausgangslage.md) | Prüfung von Repository und Entwicklungsumgebung |
| 02 | [Systemarchitektur](02-architektur.md) | Modularer Monolith, Schichten, Technologien, Betrieb |
| 03 | [Datenmodell und ER-Diagramm](03-datenmodell.md) | Implementierte Tabellen, Zielmodell, Constraints |
| 04 | [Roadmap](04-roadmap.md) | Phasen 0–7 mit Abnahmekriterien |
| 05 | [Berechtigungskonzept](05-berechtigungskonzept.md) | Rollen, Rechte, Mandantentrennung |
| 06 | [Technisches Risikoregister](06-risikoregister.md) | Risiken, Bewertung, Gegenmaßnahmen |
| 07 | [Designsystem](07-designsystem.md) | Farben, Komponenten, Bedienmuster, Barrierefreiheit |
| 08 | [Artikelmanagement](08-artikelmanagement.md) | Fachliche und technische Beschreibung der ersten Funktion |
| 09 | [Product Backlog](09-backlog.md) | Priorisierte Epics und User Stories |
| 10 | [Domänenstruktur](10-domaenen.md) | Fachliche Domänen und ihre Grenzen |
| 11 | [Entwicklung und Tests](11-entwicklung-und-tests.md) | Einrichtung, Befehle, Teststrategie, Testergebnisse |
| 12 | [Sicherheitskonzept](12-sicherheitskonzept.md) | Security by Design, Datenschutz, GoBD-Bezug |
| 13 | [Preismanagement und Label Studio](13-preismanagement.md) | Kalkulation, Preishistorie, Freigaben, Zeitsteuerung, Kassen-CSV, Etiketten (Phase 2) |
| 14 | [Bestand, Wareneingang und Inventur](14-bestand-wareneingang-inventur.md) | Bestandsbuch, Bestandsarten, Reservierungen, Wareneingang, Inventur (Phase 3) |
| 15 | [Einkauf, Bestellwesen und Disposition](15-einkauf-bestellwesen.md) | Lieferanten, Bestellvorschlag, Bestellungen mit Freigabe, Bestellschein, Wareneingang gegen Bestellung, Rechnungsprüfung (Phase 4) |
| 16 | [Kunden, Angebote und Kundenaufträge](16-kundenauftraege.md) | Kundenstamm, Angebote, Aufträge mit Reservierung, Fehlware beim Lieferanten, Ausgabe und Belege (Phase 5) |
| 17 | [Sortimentsanalyse](17-sortimentsanalyse.md) | ABC/XYZ aus Absatzdaten, Langsamdreher, Übernahme in den Artikelstamm (Phase 5) |
| 18 | [Retouren](18-retouren.md) | Kunden- und Lieferantenretouren, Einbuchung je Zustand, Gutschriften, Belege (Phase 5) |
| 19 | [Flächenmanagement](19-flaechenmanagement.md) | Marktplan, Regale, Platzierungen, Facing-Hinweise aus dem Absatz (Phase 5) |
| 20 | [Kasse](20-kasse.md) | Kassieren mit TSE, Bezahlung von Kundenaufträgen, Erstattung von Retouren, Tagesabschluss (Phase 5, E1) |
| 21 | [Benutzerverwaltung](21-benutzerverwaltung.md) | Benutzer anlegen und sperren, Startpasswort, Zwei-Faktor-Anmeldung mit Pflicht je Rolle (Phase 1, E9) |
| 22 | [DSFinV-K-Export](22-dsfinvk.md) | Kassendaten für Betriebsprüfung und Kassennachschau, Abbildung, Annahmen (Phase 5) |
| 23 | [Business Intelligence](23-business-intelligence.md) | KPI-Katalog mit Formeln und Datenherkunft, Drill-down bis zum Beleg, Annahmen (Phase 6) |

Die maschinenlesbare API-Beschreibung (OpenAPI 3.1) liefert die laufende Anwendung unter `/api/v1/openapi.json`.
