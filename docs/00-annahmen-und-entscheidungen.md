# Annahmen und offene fachliche Entscheidungen

## Getroffene Annahmen

| Nr. | Annahme | Auswirkung |
| --- | --- | --- |
| A1 | Ein Mandant (Organisation) entspricht einem Unternehmen; Standorte, Lager und Lagerplätze hängen darunter. | Alle fachlichen Tabellen tragen `organization_id`; Abfragen filtern immer danach. |
| A2 | Die interne Artikelnummer ist je Organisation eindeutig und wird von Menschen vergeben (keine automatische Nummernvergabe). | Pflichtfeld, Unique-Constraint `(organization_id, article_number)`. Ein Nummernkreis kann später ergänzt werden. |
| A3 | Ein Barcode gehört je Organisation genau einem Artikel. | Unique-Constraint `(organization_id, code)`; verhindert Fehlscans an der Kasse. |
| A4 | Artikel werden nicht gelöscht, sondern ausgelistet (Status `DELISTED`). | Datenbank-Trigger verhindert `DELETE` auf `products`. |
| A5 | Varianten (z. B. Farbe, Länge) sind eigenständige Artikel mit Verweis auf einen Hauptartikel. | Tabelle `product_variants`; jede Variante hat eigene Nummer, eigenen Barcode und künftig eigenen Bestand. |
| A6 | ABC-/XYZ-Klassen werden bis zur Verfügbarkeit von Absatzdaten manuell gepflegt. | Felder vorhanden, Berechnung folgt in Phase 5. |
| A7 | Steuerschlüssel sind organisationsspezifisch gepflegte Kennzeichen (z. B. „1“ = 19 %). | Tabelle `tax_codes`; die Zuordnung zur Kasse ist mit dem Kassenanbieter abzustimmen. |
| A8 | Einheitenkürzel folgen intern deutschen Kürzeln (STK, M, KG), für EDI wird der UN/ECE-Rec-20-Code mitgeführt. | Spalte `unece_code` in `product_units`. |
| A9 | Leere Zellen in einem Import überschreiben vorhandene Werte nicht. | Sicherer Standard gegen versehentliches Löschen von Stammdaten durch unvollständige Listen. |
| A10 | Synchrone Importe bis 10.000 Zeilen sind für die Startphase ausreichend. | Größere Importe werden in Phase 6/7 über eine Redis-Job-Queue verarbeitet. |
| A11 | Gespeicherte Filteransichten und Spaltenauswahl werden zunächst im Browser (localStorage) gehalten. | Serverseitige, benutzerbezogene Speicherung ist im Backlog (B-UX-03). |
| A12 | Demodaten verwenden GTINs mit Präfix 29 (GS1-Bereich für interne Nutzung). | Keine Kollision mit realen Produkten; das System klassifiziert sie korrekt als `INTERNAL`. |
| A13 | Listen-EK und absolute Bezugskosten beim Lieferanten gelten je **Basiseinheit** des Artikels (Phase 2). | Kalkulation ohne Umrechnung; die Umrechnung von Einkaufs- bzw. Preiseinheiten folgt mit dem Einkauf (Phase 4). Das Artikelformular beschriftet das Feld entsprechend. |
| A14 | Freigabevorgaben bis zur Entscheidung E6: Freigabe bei negativer Marge, fehlendem EK, Unterschreiten der Preisuntergrenze und Änderungen ≥ 10 % (nicht bei Aktionen); Zielspanne 35 %, Mindestspanne 10 %, Rundung auf ,x9. | Alle Werte sind unter *Pricing → Preisregeln* änderbar und werden protokolliert. |
| A15 | Bis zur Entscheidung E1 werden Preisänderungen für die Kasse nur als CSV-Datei (Test-Adapter) bereitgestellt. | Jede Änderung wird genau einmal exportiert; eine echte Kassenanbindung fehlt. |

## Offene fachliche Entscheidungen

| Nr. | Frage | Benötigt bis | Ansprechpartner |
| --- | --- | --- | --- |
| E1 | Welches Kassensystem (inkl. TSE) wird angebunden, und welche Schnittstelle bietet es (Artikel-, Preis-, Bonexport)? | Phase 2 (Preise) | Geschäftsführung / Kassenanbieter |
| E2 | Welche Hagebau-/Verbandssysteme liefern Stammdaten (DATANORM, BMEcat, PRICAT) und in welcher Version? | Phase 6 | Einkauf / Verband |
| E3 | Führendes System je Datenbereich im Parallelbetrieb (Artikel, Preise, Bestände). | vor Phase 7 | Geschäftsführung |
| E4 | Nummernkreis für neue Artikelnummern (manuell, je Warengruppe, fortlaufend)? | Phase 1 (Ende) | Stammdatenpflege |
| E5 | Regeln für negative Bestände (erlauben, warnen, sperren – je Warengruppe?) | Phase 3 | Marktleitung |
| E6 | Freigabeprozess (Vier-Augen-Prinzip) für welche Änderungen: Preise, Auslistung, Inventurdifferenzen ab Betrag X? | Phase 2 | Marktleitung |
| E7 | Wo werden Produktbilder und Sicherheitsdatenblätter gespeichert (lokal, S3-kompatibler Speicher)? Aufbewahrungsfristen? | Phase 1 (Dokumente) | IT / Datenschutz |
| E8 | Werden mehrere Organisationen (z. B. Schwesterunternehmen) in einer Instanz betrieben? | Phase 1 (Ende) | Geschäftsführung |
| E9 | Ist MFA für alle Benutzer oder nur für privilegierte Rollen verpflichtend? | Phase 1 (Ende) | IT-Sicherheit |
| E11 | Werden elektronische Preisschilder (ESL) eingesetzt, und welches System? | Phase 6 | Marktleitung / IT |
| E10 | Rechtliche Prüfung GoBD/DSGVO (Verfahrensdokumentation, Löschkonzept) durch Steuerberatung/Datenschutzbeauftragte. | vor Produktivstart | extern |

Rechtliche Konformität (GoBD, DSGVO, KassenSichV) wird **nicht** behauptet. Die technischen Vorkehrungen sind in
[12-sicherheitskonzept.md](12-sicherheitskonzept.md) beschrieben und müssen fachlich und rechtlich geprüft werden.
