# Online-Testversion (Demo auf Render)

Damit MÜLLER ONE ohne lokale Installation im Browser ausprobiert werden kann, enthält das Repository
eine fertige Konfiguration für den Hoster [Render](https://render.com):

| Datei | Zweck |
| --- | --- |
| `render.yaml` | Blueprint: kostenlose Postgres-Datenbank + kostenloser Webdienst (Region Frankfurt) |
| `Dockerfile.demo` | Baut die Anwendung als Demo-Image |
| `docker/demo/start.sh` | Beim Start: Migrationen, Demodaten (nur beim ersten Start), dann Server |

## Einrichtung (einmalig, ca. 10 Minuten)

1. Auf <https://dashboard.render.com/register> mit dem GitHub-Konto anmelden ("Sign up with GitHub").
2. Im Dashboard **New → Blueprint** wählen, Render den Zugriff auf das Repository `mueller-one` erlauben
   und das Repository auswählen (Branch `main`).
3. Render zeigt die Datenbank `mueller-one-demo-db` und den Dienst `mueller-one-demo`. Auf **Apply** klicken.
4. Der erste Build dauert etwa 5–10 Minuten. Danach steht oben im Dienst die Adresse
   (z. B. `https://mueller-one-demo.onrender.com`).

Anmeldung z. B. mit `einkauf@demo.mueller-one.local`, Passwort `Demo-Passwort-2026!`
(weitere Rollen: `stammdaten@`, `lager@`, `verkauf@`; `admin@` und `marktleitung@` verlangen bei der
ersten Anmeldung die Einrichtung einer Authenticator-App).

## Einschränkungen des kostenlosen Plans

- Nach 15 Minuten ohne Aufruf schläft der Dienst ein; der nächste Aufruf dauert dann etwa eine Minute.
- Die kostenlose Datenbank läuft nach **30 Tagen** ab (Render schickt vorher eine E-Mail). Danach entweder
  auf einen bezahlten Plan wechseln oder Datenbank löschen und den Blueprint neu anwenden
  (die Demodaten werden dann frisch angelegt).
- Kasse nur im Trainingsmodus (TSE-Simulation). Keine echten Daten eingeben: die Demo ist nicht für den
  Echtbetrieb gedacht (keine Backups, kein Auftragsverarbeitungsvertrag geprüft).

Jede Änderung auf `main` wird automatisch neu ausgerollt. Eingegebene Testdaten bleiben dabei erhalten.
