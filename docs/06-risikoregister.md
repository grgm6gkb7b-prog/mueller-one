# Technisches Risikoregister

Bewertung: Eintrittswahrscheinlichkeit (W) und Auswirkung (A) jeweils 1 (gering) bis 3 (hoch); Risiko = W × A.

| ID | Risiko | W | A | R | Gegenmaßnahme | Status |
| --- | --- | :-: | :-: | :-: | --- | --- |
| R01 | Doppelte oder verlorene Bestandsbuchungen bei gleichzeitigen Vorgängen | 3 | 3 | 9 | Ledger mit Idempotenzschlüssel und Unique-Constraint, Transaktionen mit Zeilensperren, Nebenläufigkeitstests | geplant (Phase 3); Muster bereits beim Import umgesetzt und getestet |
| R02 | Unklare Kassenschnittstelle verzögert Preis- und Absatzfunktionen | 3 | 3 | 9 | E1 entschieden (eigene Kasse, Cloud-TSE); offen bleibt die Einrichtung der echten TSE (fiskaly-Adapter ungeprüft gegen die Sandbox) | gemindert |
| R03 | Rechtliche Anforderungen (GoBD, KassenSichV, DSGVO) falsch eingeschätzt | 2 | 3 | 6 | Keine eigene Kasse/TSE, unveränderliche Protokolle, externe Prüfung vor Produktivstart (E10) | offen |
| R04 | Datenqualität der Altdaten unzureichend für Migration | 3 | 2 | 6 | Data Quality Score, Testimport ohne Buchung, Fehlerberichte je Zeile | teilweise umgesetzt |
| R05 | Suchperformance bei 500.000 Artikeln | 2 | 2 | 4 | Trigramm-Indizes, serverseitige Paginierung, Lasttest mit synthetischen Daten | Indizes umgesetzt, Lasttest offen |
| R06 | Große Importe blockieren Anfragen (synchron) | 2 | 2 | 4 | Grenze 10.000 Zeilen; Redis-Job-Queue für große Importe | Grenze umgesetzt |
| R07 | Versionswechsel der Kernbibliotheken (Next.js 16, Prisma 7, Better Auth) mit Breaking Changes | 2 | 2 | 4 | Feste Versionen im Lockfile, automatisierte Tests als Sicherheitsnetz, Updates in eigenen PRs | laufend |
| R08 | Unberechtigter Zugriff durch fehlende Prüfung in neuem Endpunkt | 2 | 3 | 6 | Prüfung in Service-Funktion statt nur im UI, `withAuth`-Wrapper, Integrationstests je Recht, Code-Review | umgesetzt für Artikel |
| R09 | Verlust von Änderungsnachvollziehbarkeit | 1 | 3 | 3 | Audit Log per Trigger schreibgeschützt, Historie in derselben Transaktion | umgesetzt und getestet |
| R10 | Gleitkomma-Rundungsfehler bei Preisen und Mengen | 2 | 3 | 6 | `DECIMAL` in DB, Strings in API, Rundungsregeln je Einheit (`product_units.decimals`) | umgesetzt für Stammdaten |
| R11 | Unvollständige Datensicherung | 2 | 3 | 6 | Backup-/Restore-Konzept mit regelmäßigem Restore-Test (Phase 7), PITR für PostgreSQL | geplant |
| R12 | Abhängigkeit von Paketregistern/Registries beim Build (Rate Limits) | 2 | 1 | 2 | Lockfile, Image-Mirror, CA-/Proxy-Unterstützung im Dockerfile | umgesetzt |
| R13 | Formel-Injection in CSV/Excel-Exporten | 2 | 2 | 4 | `escapeFormulae` beim CSV-Export | umgesetzt und getestet |
| R14 | KI liefert falsche oder nicht nachvollziehbare Aussagen | 2 | 3 | 6 | Nur serverseitige Analysefunktionen, Offenlegung von Daten/Zeiträumen/Annahmen, keine autonomen Buchungen | geplant (Phase 6) |
