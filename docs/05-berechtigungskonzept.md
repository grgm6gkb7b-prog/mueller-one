# Berechtigungskonzept

## Prinzipien

- **Rollenbasiert (RBAC):** Benutzer erhalten Rollen, Rollen bündeln Rechte. Rechte sind feingranular je Aktion.
- **Serverseitig:** Jede Service-Funktion prüft das benötigte Recht (`requirePermission`). Die Oberfläche blendet
  Aktionen ohne Recht nur zusätzlich aus.
- **Aktuell bei jeder Anfrage:** Rechte werden nicht im Cookie gespeichert, sondern pro Anfrage aus der Datenbank
  geladen. Gesperrte Benutzer (`is_active = false`) verlieren sofort den Zugriff (getestet).
- **Mandantentrennung:** Die Organisation stammt aus dem Benutzerkonto, nie aus Anfrageparametern. Zugriffe auf
  Datensätze anderer Organisationen liefern „nicht gefunden“ (keine Informationspreisgabe, getestet).
- **Minimalprinzip:** Lesende Rollen (Lager, Verkauf) erhalten nur `product.read`.

## Rechte (Stand Phase 1)

| Recht | Beschreibung |
| --- | --- |
| `product.read` | Artikel anzeigen und suchen |
| `product.create` | Artikel anlegen |
| `product.update` | Artikel bearbeiten |
| `product.status` | Sortimentsstatus ändern (sperren, auslisten) |
| `product.import` | Artikel importieren |
| `product.export` | Artikellisten exportieren |
| `product.history` | Änderungshistorie einsehen |
| `supplier.read` | Lieferanten anzeigen |
| `admin.users` | Benutzer und Rollen einsehen |

## Rollenmatrix

| Recht | Administration | Marktleitung | Stammdatenpflege | Einkauf | Lager | Verkauf |
| --- | :-: | :-: | :-: | :-: | :-: | :-: |
| product.read | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| product.create | ✓ | ✓ | ✓ | – | – | – |
| product.update | ✓ | ✓ | ✓ | ✓ | – | – |
| product.status | ✓ | ✓ | – | – | – | – |
| product.import | ✓ | ✓ | ✓ | – | – | – |
| product.export | ✓ | ✓ | ✓ | ✓ | – | – |
| product.history | ✓ | ✓ | ✓ | ✓ | – | – |
| supplier.read | ✓ | ✓ | ✓ | ✓ | – | – |
| admin.users | ✓ | – | – | – | – | – |

Quelle der Wahrheit ist `src/server/authz/permissions.ts`; der Seed gleicht Tabellen `permissions`, `roles` und
`role_permissions` daraus ab. Die Seite *Administration* zeigt die tatsächlich in der Datenbank hinterlegte Matrix.

## Geplante Erweiterungen

| Thema | Planung |
| --- | --- |
| MFA | TOTP über das Better-Auth-Plugin `twoFactor`, Pflicht für Administration und Marktleitung (Entscheidung E9) |
| Standortbezogene Rechte | `user_roles` um `store_id` erweitern (Rolle gilt nur für einen Markt) |
| Vier-Augen-Prinzip | `approval_requests`: kritische Änderungen (Preise, Auslistung, Inventurdifferenzen) werden beantragt und von einer zweiten Person mit Freigaberecht bestätigt; Antragsteller ≠ Freigebender wird serverseitig erzwungen |
| Benutzerverwaltung | Anlegen, Sperren, Rollen zuweisen in der Oberfläche; jede Änderung im Audit Log |
| Rechte je Phase | z. B. `price.update`, `price.approve`, `stock.post`, `stock.correct`, `inventory.approve`, `purchase.approve` |
