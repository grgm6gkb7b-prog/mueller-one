# Berechtigungskonzept

## Prinzipien

- **Rollenbasiert (RBAC):** Benutzer erhalten Rollen, Rollen bündeln Rechte. Rechte sind feingranular je Aktion.
- **Serverseitig:** Jede Service-Funktion prüft das benötigte Recht (`requirePermission`). Die Oberfläche blendet
  Aktionen ohne Recht nur zusätzlich aus.
- **Aktuell bei jeder Anfrage:** Rechte werden nicht im Cookie gespeichert, sondern pro Anfrage aus der Datenbank
  geladen. Gesperrte Benutzer (`is_active = false`) verlieren sofort den Zugriff (getestet).
- **Mandantentrennung:** Die Organisation stammt aus dem Benutzerkonto, nie aus Anfrageparametern. Zugriffe auf
  Datensätze anderer Organisationen liefern „nicht gefunden“ (keine Informationspreisgabe, getestet).
- **Minimalprinzip:** Jede Rolle erhält nur die Rechte ihres Arbeitsbereichs. Der Verkauf führt Kundenaufträge, kann aber nicht beim Lieferanten bestellen; das Lager gibt Ware aus, legt aber keine Aufträge an.

## Rechte (Stand Phase 5, Benutzerverwaltung)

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
| `supplier.manage` | Lieferanten anlegen, ändern, deaktivieren |
| `purchase.read` | Bestellungen, Bestellvorschlag und Zulauf einsehen |
| `purchase.order` | Bestellungen anlegen, ändern, absenden, als übermittelt kennzeichnen, stornieren |
| `purchase.approve` | Bestellungen ab der Freigabeschwelle freigeben oder ablehnen (Vier-Augen-Prinzip) |
| `purchase.settings` | Einkaufsregeln (Freigabeschwelle, Absatzzeitraum) ändern |
| `price.read` | Preise, Kalkulation und Preishistorie einsehen |
| `price.manage` | Preisänderungen beantragen, Kalkulation pflegen |
| `price.approve` | Preisänderungen freigeben oder ablehnen (Vier-Augen-Prinzip) |
| `price.settings` | Preisregeln, Freigabeschwellen und Kassenexport verwalten |
| `label.print` | Etiketten-Druckaufträge anlegen, drucken, bestätigen |
| `label.design` | Etikettenvorlagen gestalten |
| `admin.users` | Benutzer und Rollen einsehen |
| `admin.manage` | Benutzer anlegen, sperren, Rollen zuweisen, Passwort und Zwei-Faktor zurücksetzen, MFA-Pflicht je Rolle |
| `inventory.read` | Bestände, Buchungsjournal und Reservierungen einsehen |
| `inventory.post` | Manuelle Bestandsbuchungen (Umlagerung, Abschrift, Bruch, Retoure …) |
| `inventory.reverse` | Buchungen und gebuchte Wareneingänge stornieren (Gegenbuchung) |
| `inventory.reserve` | Ware reservieren, Reservierungen auflösen |
| `inventory.settings` | Lagerstruktur und Bestandsregeln pflegen |
| `receiving.process` | Wareneingänge erfassen, buchen, einräumen |
| `stocktaking.count` | In laufenden Inventuren zählen (bei Blindzählung ohne Buchbestand) |
| `stocktaking.manage` | Inventuren anlegen, auswerten, Nachzählung anfordern, buchen, abbrechen |
| `customer.read` | Kunden anzeigen und suchen |
| `customer.manage` | Kunden anlegen, ändern, deaktivieren |
| `order.read` | Angebote und Kundenaufträge einsehen, Belege drucken |
| `order.manage` | Angebote und Aufträge anlegen, ändern, bestätigen, reservieren, stornieren |
| `order.fulfill` | Ware aus Kundenaufträgen an den Kunden ausgeben |
| `assortment.read` | Sortimentsanalyse (ABC/XYZ, Langsamdreher) einsehen und exportieren |
| `assortment.manage` | ABC/XYZ-Klassen in den Artikelstamm übernehmen, Analysevorgaben ändern |
| `return.read` | Kunden- und Lieferantenretouren einsehen, Belege drucken |
| `return.customer` | Kundenretouren erfassen, buchen, verwerfen |
| `return.supplier` | Lieferantenretouren erfassen, versenden, Gutschrift erfassen, verwerfen |
| `space.read` | Marktplan, Regale, Platzierungen und Facing-Hinweise einsehen |
| `space.manage` | Regale anlegen, ändern, löschen, Artikel platzieren, Grundfläche pflegen |
| `pos.read` | Kassenbelege, Schichten und Tagesabschlüsse einsehen |
| `pos.sell` | Kasse öffnen, kassieren, Aufträge und Retouren abrechnen, Einlage/Entnahme, Tagesabschluss |
| `pos.manage` | Kassen anlegen und verwalten, Unternehmensdaten für Kassenbelege pflegen |
| `pos.export` | Kassendaten nach DSFinV-K exportieren (Betriebsprüfung, Kassennachschau) |
| `report.read` | Kennzahlen und Auswertungen (Business Intelligence) einsehen |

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
| supplier.manage | ✓ | ✓ | ✓ | ✓ | – | – |
| purchase.read | ✓ | ✓ | – | ✓ | ✓ | – |
| purchase.order | ✓ | ✓ | – | ✓ | – | – |
| purchase.approve | ✓ | ✓ | – | – | – | – |
| purchase.settings | ✓ | ✓ | – | – | – | – |
| price.read | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| price.manage | ✓ | ✓ | – | ✓ | – | – |
| price.approve | ✓ | ✓ | – | – | – | – |
| price.settings | ✓ | ✓ | – | – | – | – |
| label.print | ✓ | ✓ | ✓ | – | ✓ | ✓ |
| label.design | ✓ | ✓ | ✓ | – | – | – |
| admin.users | ✓ | – | – | – | – | – |
| admin.manage | ✓ | – | – | – | – | – |
| inventory.read | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| inventory.post | ✓ | ✓ | – | – | ✓ | – |
| inventory.reverse | ✓ | ✓ | – | – | – | – |
| inventory.reserve | ✓ | ✓ | – | – | ✓ | ✓ |
| inventory.settings | ✓ | ✓ | – | – | – | – |
| receiving.process | ✓ | ✓ | – | ✓ | ✓ | – |
| stocktaking.count | ✓ | ✓ | – | – | ✓ | – |
| stocktaking.manage | ✓ | ✓ | – | – | – | – |
| customer.read | ✓ | ✓ | – | ✓ | ✓ | ✓ |
| customer.manage | ✓ | ✓ | – | – | – | ✓ |
| order.read | ✓ | ✓ | – | ✓ | ✓ | ✓ |
| order.manage | ✓ | ✓ | – | – | – | ✓ |
| order.fulfill | ✓ | ✓ | – | – | ✓ | ✓ |
| assortment.read | ✓ | ✓ | ✓ | ✓ | – | – |
| assortment.manage | ✓ | ✓ | – | ✓ | – | – |
| return.read | ✓ | ✓ | – | ✓ | ✓ | ✓ |
| return.customer | ✓ | ✓ | – | – | ✓ | ✓ |
| return.supplier | ✓ | ✓ | – | ✓ | ✓ | – |
| space.read | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| space.manage | ✓ | ✓ | – | ✓ | – | – |
| pos.read | ✓ | ✓ | – | – | – | ✓ |
| pos.sell | ✓ | ✓ | – | – | – | ✓ |
| pos.manage | ✓ | ✓ | – | – | – | – |
| pos.export | ✓ | ✓ | – | – | – | – |
| report.read | ✓ | ✓ | – | ✓ | – | – |

Vier-Augen-Prinzip für Preise: Antragsteller ≠ Freigebender wird im Dienst und per CHECK-Constraint in der Datenbank erzwungen (siehe [13-preismanagement.md](13-preismanagement.md)). Für Bestellungen gilt dasselbe ab der Freigabeschwelle (`purchase_orders_four_eyes`, siehe [15-einkauf-bestellwesen.md](15-einkauf-bestellwesen.md)); die Rolle Einkauf kann bestellen, aber nicht freigeben. Fehlware aus Kundenaufträgen beim Lieferanten zu bestellen braucht zusätzlich `purchase.order` (siehe [16-kundenauftraege.md](16-kundenauftraege.md)).

Quelle der Wahrheit ist `src/server/authz/permissions.ts`; der Seed gleicht Tabellen `permissions`, `roles` und
`role_permissions` daraus ab. Die Seite *Administration* zeigt die tatsächlich in der Datenbank hinterlegte Matrix.

## Zwei-Faktor-Anmeldung und Benutzerverwaltung

TOTP über das Better-Auth-Plugin `twoFactor`. Pflicht je Rolle (`roles.requires_mfa`), voreingestellt für Administration und Marktleitung (Entscheidung E9), für Administration nicht abschaltbar. Solange Startpasswort oder verlangte MFA-Einrichtung offen sind, ist nur „Mein Konto“ erreichbar. Details: [21-benutzerverwaltung.md](21-benutzerverwaltung.md).

## Geplante Erweiterungen

| Thema | Planung |
| --- | --- |
| Standortbezogene Rechte | `user_roles` um `store_id` erweitern (Rolle gilt nur für einen Markt) |
| Vier-Augen-Prinzip | Für Preise (Phase 2), Inventurdifferenzen ab Schwellenwert (Phase 3) und Bestellungen ab Wertgrenze (Phase 4) umgesetzt. Weitere kritische Änderungen (Auslistung, Inventurdifferenzen) werden beantragt und von einer zweiten Person mit Freigaberecht bestätigt; Antragsteller ≠ Freigebender wird serverseitig erzwungen |
| Rechte je Phase | z. B. `price.update`, `price.approve`, `stock.post`, `stock.correct`, `inventory.approve`, `purchase.approve` |
