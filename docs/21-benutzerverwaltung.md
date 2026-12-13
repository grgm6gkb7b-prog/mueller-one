# Benutzerverwaltung und Zwei-Faktor-Anmeldung

Stand: Phase 1 abgeschlossen (11.12.2026). Entscheidung E9: Zwei-Faktor-Pflicht für Administration und Marktleitung, für weitere Rollen durch die Administration zuschaltbar.

## Überblick

| Funktion | Wo | Recht |
| --- | --- | --- |
| Benutzerliste mit Rollen, Zwei-Faktor-Status, letzter Anmeldung, Filter | Administration → Benutzer | `admin.users` |
| Benutzer anlegen (Name, E-Mail, Startpasswort, Rollen) | Administration → Benutzer anlegen | `admin.manage` |
| Name und Rollen ändern, sperren und entsperren | Administration → Benutzer | `admin.manage` |
| Startpasswort neu setzen | Administration → Benutzer → Passwort zurücksetzen | `admin.manage` |
| Zwei-Faktor zurücksetzen (z. B. Telefon verloren) | Administration → Benutzer | `admin.manage` |
| MFA-Pflicht je Rolle | Administration → Rollen und MFA | `admin.manage` |
| Rechtematrix (lesend, aus dem Code) | Administration → Rechtematrix | `admin.users` |
| Eigenes Passwort ändern, Authenticator einrichten, Backup-Codes erneuern | Mein Konto (Klick auf den eigenen Namen) | jeder angemeldete Benutzer |

`admin.manage` hat nur die Rolle Administration.

## Ablauf für neue Mitarbeiter

1. Die Administration legt den Benutzer mit einem **Startpasswort** an. Die Schaltfläche „Erzeugen“ liefert ein zufälliges Passwort mit 16 Zeichen. Das Passwort bitte persönlich übergeben und nicht per E-Mail schicken, denn ein Mailversand ist noch nicht eingerichtet.
2. Bei der ersten Anmeldung leitet jede Seite auf **Mein Konto** um, bis ein eigenes Passwort vergeben ist. Die REST-API antwortet in dieser Zeit mit `403 ACCOUNT_SETUP_REQUIRED` (`details.step = "PASSWORD"`).
3. Verlangt eine Rolle des Benutzers die Zwei-Faktor-Anmeldung, folgt die Einrichtung (`details.step = "MFA"`):
   - Der Benutzer bestätigt sein Passwort.
   - Er scannt den QR-Code mit einer Authenticator-App (Microsoft Authenticator, Google Authenticator, 2FAS u. a.) oder gibt den Schlüssel von Hand ein.
   - Er bestätigt mit dem angezeigten Code.
   - Danach werden **10 Backup-Codes** einmalig angezeigt. Jeder Code gilt genau einmal.
4. Ab dann fragt die Anmeldung nach E-Mail und Passwort den sechsstelligen Code ab. Ersatzweise ist ein Backup-Code möglich. „Gerät vertrauen“ wird nicht angeboten.

Wird eine Rolle nachträglich MFA-pflichtig oder bekommt ein Benutzer eine Pflichtrolle, wird die Einrichtung beim nächsten Seitenaufruf verlangt. Eine Neuanmeldung ist dafür nicht nötig.

## Schutzregeln

- **Kein Aussperren:**
  - Niemand kann das eigene Konto sperren.
  - Niemand kann sich selbst die Benutzerverwaltung entziehen.
  - Es bleibt immer mindestens ein aktiver Benutzer mit `admin.manage`. Das wird nach der Änderung und unter Datenbanksperre geprüft, sodass auch zwei gleichzeitige Änderungen den letzten Administrator nicht entfernen können.
- **Sofort wirksam:**
  - Rechte werden bei jeder Anfrage neu geladen.
  - Sperren, Passwort-Reset und Zwei-Faktor-Reset löschen alle Sitzungen des Benutzers.
  - Gesperrte Konten erhalten auch bei richtigem Passwort keine Sitzung (Hook `session.create.before`).
- **Eigene Zwei-Faktor-Anmeldung:** Den eigenen zweiten Faktor setzt immer eine andere Person mit Benutzerverwaltung zurück.
- **ADMIN bleibt Pflicht:** Für die Rolle Administration lässt sich die MFA-Pflicht nicht abschalten. Das erzwingt der Dienst und zusätzlich die CHECK-Bedingung `roles_admin_requires_mfa`.
- **Pflichtrollen:** Benutzer mit Pflichtrolle können die Zwei-Faktor-Anmeldung in „Mein Konto“ nicht deaktivieren. Wer sie über die Auth-API dennoch abschaltet, muss sie beim nächsten Aufruf neu einrichten.
- **Passwörter:**
  - Länge 12 bis 128 Zeichen, darf nicht der E-Mail-Adresse entsprechen.
  - Gehasht mit scrypt (Better Auth), nie im Klartext gespeichert oder protokolliert.
  - Ein Passwortwechsel beendet alle anderen Sitzungen.
- **Begrenzung von Anmeldeversuchen:**
  - Anmeldung sowie TOTP- und Backup-Code-Prüfung: höchstens 10 Versuche je Minute und IP.
  - Zusätzlich höchstens 5 Fehlversuche je Anmeldevorgang.
  - Die TOTP-Einrichtung ist auf 3 Versuche je 10 Sekunden begrenzt.
- **Speicherung:** TOTP-Schlüssel und Backup-Codes liegen verschlüsselt mit `BETTER_AUTH_SECRET` in `two_factors`. Wird das Geheimnis gewechselt, müssen alle Benutzer den zweiten Faktor neu einrichten (Reset durch die Administration).

## Änderungsverlauf

Jede Änderung steht im Audit Log mit `entity_type = 'User'` bzw. `'Role'`. Erfasst werden:

- Anlegen
- Name und Rollen (vorher/nachher)
- Sperren und Entsperren
- Passwort-Reset
- Eigener Passwortwechsel
- Zwei-Faktor-Reset
- MFA-Pflicht je Rolle

Passwörter und Schlüssel erscheinen nie im Audit Log. Die Benutzerseite zeigt die letzten 50 Einträge.

## REST-API

| Methode | Pfad | Zweck |
| --- | --- | --- |
| GET/POST | `/api/v1/users` | Liste (Filter `q`, `status`), anlegen |
| GET/PATCH | `/api/v1/users/{id}` | Details mit Verlauf; Name, Rollen, `isActive` |
| POST | `/api/v1/users/{id}/password-reset` | neues Startpasswort |
| POST | `/api/v1/users/{id}/mfa-reset` | Zwei-Faktor entfernen |
| GET | `/api/v1/roles` | Rollen mit MFA-Pflicht |
| PATCH | `/api/v1/roles/{id}` | `requiresMfa` |
| GET | `/api/v1/account` | eigenes Konto und offener Pflichtschritt |
| POST | `/api/v1/account/password` | eigenes Passwort ändern (204) |

Einrichtung, Prüfung und Deaktivierung des zweiten Faktors laufen über die Better-Auth-Endpunkte unter `/api/auth/two-factor/*`.

## Betrieb

- **Demodaten:** Die Demo-Benutzer für Administration und Marktleitung müssen nach dem Seed bei der ersten Anmeldung eine Authenticator-App einrichten.
- **E2E-Tests:** Für die E2E-Tests richtet `tests/support/enroll-e2e-mfa.ts` die Schlüssel automatisch ein (nur gegen die Testdatenbank). Die Klartext-Schlüssel liegen in `tests/e2e/.auth/mfa.json`, das von Git ausgeschlossen ist.
- **Notfall:** Hat sich der letzte Administrator ausgesperrt (Telefon und Backup-Codes verloren), hilft nur ein Eingriff in der Datenbank: Den Eintrag in `two_factors` des Benutzers löschen und `users.two_factor_enabled = false` setzen. Den Eingriff im Betriebshandbuch protokollieren.

## Noch offen

- Passwort-Reset per E-Mail (B-ADM-06): Dafür muss geklärt werden, wie E-Mails versendet werden.
- Standortbezogene Rollen (B-ADM-07)
- Eigene Rollen mit frei wählbaren Rechten. Bisher sind nur die Systemrollen aus dem Code vorhanden.
- Protokollierung fehlgeschlagener Anmeldungen und Benachrichtigung bei neuen Geräten
