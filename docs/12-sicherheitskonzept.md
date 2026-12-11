# 12 – Sicherheitskonzept (Stand Phase 0)

> Dieses Dokument beschreibt technische Maßnahmen. Es ist **keine** Bestätigung einer Rechtskonformität (DSGVO, GoBD o. ä.). Diese muss fachlich und rechtlich gesondert geprüft werden.

## Umgesetzt

- **Authentifizierung:** better-auth mit E-Mail und Passwort, Passwort-Hashing (scrypt), Mindestlänge 12 Zeichen, Selbstregistrierung deaktiviert, Sitzungen 12 Stunden, Rate-Limit für Anmeldungen (10 pro Minute).
- **Autorisierung:** Rollen und Rechte in der Datenbank; jede Servicefunktion prüft das nötige Recht serverseitig (`requirePermission`). Die Oberfläche blendet Aktionen nur aus, die eigentliche Prüfung erfolgt immer auf dem Server.
- **Mandantentrennung:** Alle Abfragen sind auf die Organisation des Benutzers eingeschränkt; Integrationstests prüfen, dass fremde Datensätze nicht lesbar sind.
- **Deaktivierte Benutzer** erhalten keinen Zugriff, auch mit gültiger Sitzung.
- **Änderungshistorie:** Jede Artikeländerung schreibt in derselben Transaktion einen Eintrag in `audit_logs`. Ein Datenbank-Trigger verhindert Änderung und Löschung dieser Einträge.
- **Löschschutz:** Artikel können nicht gelöscht werden (Trigger); stattdessen Status „ausgelistet“.
- **Eingabevalidierung:** Zod-Schemas auf allen Schreib-Endpunkten, Beträge als Dezimalwerte, Datenbank-CHECK-Constraints als zweite Schicht.
- **Import:** Dateigröße max. 10 MB, 10.000 Zeilen, 100 Spalten; Prüfsumme gegen doppelte Importe; Commit nur einmal möglich.
- **Export:** CSV-Zellen, die mit `= + - @` beginnen, werden entschärft (Schutz vor Formel-Injection).
- **HTTP-Header:** X-Frame-Options DENY, X-Content-Type-Options, Referrer-Policy, Permissions-Policy.
- **Geheimnisse:** nur über Umgebungsvariablen; `.env` ist von Git ausgeschlossen. Der Container läuft als nicht-privilegierter Benutzer.

## Offen (siehe Backlog und Risikoregister)

- Content-Security-Policy mit Nonces
- Passwort-Reset per E-Mail (Benutzerverwaltung und Zwei-Faktor-Anmeldung sind umgesetzt, siehe [21-benutzerverwaltung.md](21-benutzerverwaltung.md))
- Datenschutz-Funktionen: Auskunft, Löschkonzept für personenbezogene Daten, Aufbewahrungsfristen
- Backup und Wiederherstellung: geplant sind tägliche `pg_dump`-Sicherungen plus WAL-Archivierung, verschlüsselt und außerhalb des Servers gespeichert, mit regelmäßigen Wiederherstellungstests. Noch nicht umgesetzt.
- Protokollierung sicherheitsrelevanter Ereignisse (Anmeldungen, Rechteänderungen) und Monitoring
- Externe Sicherheitsprüfung vor Produktivbetrieb
