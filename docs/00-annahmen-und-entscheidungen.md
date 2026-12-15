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
| A16 | Vorgabe bis zur Entscheidung E5: negativer **freier** Bestand ist erlaubt, erzeugt aber eine Warnung (Regel „Warnen“). Reservierter, gesperrter und beschädigter Bestand kann nie negativ werden. | Unter *Inventory Management → Lagerstruktur und Regeln* auf „Erlauben“ oder „Sperren“ umstellbar (protokolliert). Eine Regel je Warengruppe ist vorbereitet, aber nicht umgesetzt. |
| A17 | Vorgabe bis zur Entscheidung E6 für Inventuren: Ab einem Differenzwert von 500 € (Summe der Beträge × Einstandspreis) muss eine andere Person buchen als die, die die Inventur angelegt hat. | Schwelle unter *Lagerstruktur und Regeln* änderbar. |
| A18 | Beim Wareneingang entstehen Preisschilder standardmäßig nur für Artikel, die am Ziellagerplatz bisher keinen Bestand hatten („Nur neue Artikel“). | Umstellbar auf „Alle Artikel“ oder „Keine“. Artikel ohne gültigen Verkaufspreis erscheinen im Differenzprotokoll. |
| A19 | Ohne Bestellbezug gilt die Lieferscheinmenge als Sollmenge für Über- und Unterlieferung; mit Bestellbezug (ab Phase 4) die offene Bestellmenge. | Wareneingänge ohne Bestellung bleiben möglich (z. B. Streckengeschäft, Nachlieferung). |
| A20 | Mengen werden in der Basiseinheit mit höchstens drei Nachkommastellen geführt; Eingaben mit mehr Stellen als die Einheit erlaubt (z. B. 1,5 Stück) werden abgelehnt, nie gerundet. | Gebinde- und Verpackungsumrechnung beim Wareneingang folgt mit Phase 4. |
| A21 | Bestellungen ab 2.500 € netto brauchen eine Freigabe durch eine zweite Person; darunter gibt das System beim Absenden automatisch frei. **Grenze am 10.12.2026 entschieden (E12).** Freigeben darf vorerst die Marktleitung (Recht `purchase.approve`). | Schwelle unter *Procurement → Einkaufsregeln* änderbar (0 = jede Bestellung), protokolliert. |
| A22 | Der Tagesbedarf für den Bestellvorschlag ist der Durchschnitt der Verkaufsbuchungen der letzten 90 Tage. | Zeitraum (7–730 Tage) unter *Einkaufsregeln* änderbar. Saison- und Prognoseverfahren folgen mit Phase 6. |
| A23 | Der Bestellvorschlag nutzt den Hauptlieferanten (sonst den ersten aktiven) und rundet auf Mindestbestellmenge und ganze Verpackungseinheiten auf, nie ab. | Mengen sind vor der Übernahme änderbar; Mindestbestellwert und Frachtfreigrenze werden nur als Hinweis angezeigt. |
| A24 | Der Bestellschein wird als PDF erzeugt und vom Einkauf selbst versendet; danach wird die Bestellung manuell als übermittelt gekennzeichnet. | E-Mail-Versand und EDI (ORDERS/ORDRSP) folgen mit dem Integration Hub (Phase 6). |
| A25 | Preise in Angeboten und Kundenaufträgen sind Bruttopreise je Basiseinheit. Ohne Angabe gilt der aktuelle Verkaufspreis (Markt, sonst zentral); Netto und MwSt werden je Steuersatz aus der Bruttosumme gerechnet. | Abweichender Preis und Rabatt je Position möglich, Unterschreitung des Regalpreises wird angezeigt. Eine Freigabe für Rabatte ist noch nicht vorgesehen. |
| A26 | Angebote gelten ohne Angabe 14 Tage. Ein abgelaufenes Angebot kann trotzdem angenommen werden; der Beleg weist dann darauf hin, die Preise zu prüfen. | Gültigkeit je Angebot änderbar. |
| A27 | Reservierungen aus Kundenaufträgen laufen nicht ab. Sie werden nur über den Auftrag ausgegeben oder aufgelöst (Öffnen zur Bearbeitung, Storno). | Eine Frist mit Erinnerung für nicht abgeholte Ware kann später ergänzt werden. |
| A28 | Die Ausgabe an den Kunden bucht den Verkauf im Bestand; an der Kasse wird der Auftrag nur bezahlt (über die Auftragsnummer, je Steuersatz, ohne Bestandsbuchung). | Umgesetzt mit der Kasse (E1). Nach Storno einer Vorkasse zahlt die Kasse den nicht ausgegebenen Teil zurück. |
| A29 | Fehlware wird beim Vorzugslieferanten als eigene Bestellung mit Kundenbezug bestellt. Sie zählt nicht als Zulauf für den Bestellvorschlag; die gelieferte Menge wird beim Wareneingang für den Auftrag reserviert. | Wird der Auftrag storniert, bleibt die Bestellung bestehen (Hinweis an Einkauf). |
| A30 | Kunden werden nur mit Angaben gespeichert, die für Angebot, Auftrag und Abholung oder Lieferung nötig sind, und nie gelöscht, sondern deaktiviert. | Löschung bzw. Anonymisierung nach Aufbewahrungsfrist ist Teil von E10. |
| A31 | Die Sortimentsanalyse bewertet den Absatz aus dem Bestandsbuch mit dem heute gültigen Verkaufspreis brutto (zentrale Preisliste), ohne Preis mit dem Einstandspreis. | Kassenverkäufe stehen als Verkaufsbuchungen im Bestandsbuch und zählen damit schon mit; Deckungsbeiträge aus Kassenumsätzen folgen. |
| A32 | ABC-Grenzen 80 % / 95 % des kumulierten Umsatzes, XYZ-Grenzen Variationskoeffizient 0,5 / 1,0 über zwölf Perioden zu 30 Tagen; unter drei Perioden Historie bleibt XYZ offen. | Unter *Assortment Management → Vorgaben* änderbar, protokolliert. |
| A33 | Langsamdreher: Bestand vorhanden und seit 90 Tagen kein Verkauf. Die Klassen werden nur auf Knopfdruck in den Artikelstamm übernommen, nie automatisch. | Frist änderbar; Übernahmen stehen im unveränderlichen Protokoll und in der Artikelhistorie. |
| A34 | Kundenretouren werden je Zustand eingebucht: einwandfrei frei verfügbar, zu prüfen gesperrt, beschädigt als beschädigter Bestand. Die Erstattung steht nur auf dem Beleg und wird an der Kasse ausgezahlt. | Umgesetzt (E1): Die Kasse erstattet über die Retourennummer genau einmal, ohne erneute Bestandsbuchung. |
| A35 | Mit Auftragsbezug kann höchstens die ausgegebene Menge zurückgenommen werden, Erstattung zum Auftragspreis nach Rabatt; ohne Bezug zum heutigen Regalpreis. Retouren ohne Kassenbon sind erlaubt. | Ob Retouren ohne Bon nur gegen Gutschein angenommen werden, entscheidet die Marktleitung (Hausregel). |
| A36 | Lieferantenretouren buchen den Bestand beim Versand aus, nicht erst bei der Gutschrift; Gutschriftswert ist der Netto-EK aus der Bestellung bzw. vom Lieferanten. | Gutschriften ohne Rechnungsprüfung; Abgleich mit der Buchhaltung folgt mit DATEV (Phase 6). |
| A37 | Gebuchte Kunden- und versendete Lieferantenretouren werden nicht storniert. Korrekturen laufen über Gegenbelege (Lieferantenretoure, Abschrift, Wareneingang). Ein Wareneingang mit Rücksendungen ist nicht mehr stornierbar. | Hält Bestandsbuch und Belege widerspruchsfrei. |
| A38 | Facing-Bewertung aus dem Absatz der letzten 90 Tage im Markt: unter 3 Tagen Reichweite zu wenige, über 60 Tagen (bei mehr als einem Facing) zu viele Facings; der Vorschlag zielt auf 7 Tage. | Werte sind feste Vorgaben im Code; eine Pflege in der Oberfläche folgt bei Bedarf. |
| A39 | Lage und Maße der Regale werden in cm als Zahlen gepflegt (Draufsicht, Drehung 0° oder 90°). Überschneidungen und Lage außerhalb der Grundfläche werden angezeigt, aber nicht verhindert. | Ein grafischer Editor folgt nur, wenn die Märkte ihn brauchen. |
| A41 | Bis die Cloud-TSE eingerichtet ist, signiert eine TSE-Simulation. Solche Bons sind deutlich als Trainingsbeleg markiert und im Laden nicht gültig. | Echtbetrieb erst mit `TSE_PROVIDER=fiskaly` und Meldung der Kassen über ELSTER. |
| A42 | Fällt die TSE aus, wird weiter kassiert; der Bon vermerkt den Ausfall, Z-Bon und Schicht zeigen die Zahl der Bons ohne Signatur. | Längere Ausfälle müssen dokumentiert und gemeldet werden (organisatorisch). |
| A43 | Kartenzahlung wird an der Kasse nur bestätigt; ein Kartenterminal (ZVT/OPI) ist noch nicht angebunden. Gemischte Zahlung (bar + Karte) ist über die API möglich, in der Oberfläche eine Zahlart je Bon. | Terminalanbindung folgt mit dem Integration Hub. |
| A45 | Rechnungsprüfung: Ein Rechnungspreis über dem Bestellpreis gilt als ausgeglichen, wenn er höchstens 2 % darüber liegt **und** der Mehrbetrag der Position höchstens 10 € netto beträgt; der Rechnungsbetrag darf um 5 Cent von der berechneten Summe abweichen. Fracht und Zuschläge sind immer eine Abweichung. | Werte in den Einkaufsregeln änderbar; mit der Buchhaltung abstimmen. |
| A46 | Lieferantenbewertung: feste Gewichte Termintreue 35, Mengentreue 25, Qualität 25, Rechnungstreue 15; Kriterien ohne Daten verteilen ihr Gewicht anteilig. Noten A ab 90, B ab 75, sonst C; unter drei Belegen vorläufig ohne Rang. Vorzeitige Lieferung gilt als pünktlich, beschädigt Geliefertes als mengentreu (aber nicht qualitätsgerecht). Die Bewertung wird nicht gespeichert, sondern aus den Belegen berechnet. | Gewichte und Grenzen mit dem Einkauf abstimmen; bei Bedarf in den Einkaufsregeln einstellbar machen. |
| A47 | Einkaufskonditionen: Es gilt die günstigste am Bestelltag für die Positionsmenge anwendbare Kondition, sonst der Listen-EK. Das Bezugsvolumen für den Jahresbonus sind gebuchte Wareneingänge zu Bestellpreisen abzüglich versandter Lieferantenretouren (nicht Rechnungsbeträge); der Bonus gilt auf das gesamte Volumen der höchsten erreichten Stufe. | Mit dem Einkauf abstimmen, ob Rechnungsbeträge oder Lieferwerte maßgeblich sind. |
| A44 | Verkauft wird aus dem Standardlagerplatz des Artikels im Markt, sonst aus dem Lagerplatz der Kasse; negativer Bestand folgt der Bestandsregel (A16). Gesperrte und nicht freigegebene Artikel und Artikel ohne Preis werden an der Kasse abgewiesen. | Ein abgeschlossener Bon wird nie storniert; Rückgaben laufen über die Kundenretoure. |
| A40 | Ein Artikel kann auf mehreren Regalen stehen; sein Absatz wird für Umsatz je Regalmeter und Reichweite nach Facings aufgeteilt. Die Breite je Facing wird an der Platzierung erfasst, weil der Artikelstamm keine Maße führt. | Mit Artikelmaßen im Stamm (Phase 6) entfällt die Doppelpflege. |
| A15 | Die eigene Kasse (E1) liest Preise direkt aus der Preisliste des Marktes. Der CSV-Test-Adapter bleibt nur für Fremdsysteme bestehen. | Jede Änderung wird genau einmal exportiert. |

## Getroffene Entscheidungen

| Nr. | Entscheidung | Datum | Umsetzung |
| --- | --- | --- | --- |
| E1 | Eigene Kasse in MÜLLER ONE mit zertifizierter Cloud-TSE (vorgesehen fiskaly SIGN DE) statt Anbindung eines fremden Kassensystems. | 11.12.2026 | [20-kasse.md](20-kasse.md); bis zur Einrichtung der TSE läuft eine Simulation (A41) |
| E9 | Zwei-Faktor-Anmeldung (TOTP) ist Pflicht für Administration und Marktleitung; die Administration kann sie für weitere Rollen einschalten, für die Administration bleibt sie immer Pflicht. | 11.12.2026 | [21-benutzerverwaltung.md](21-benutzerverwaltung.md) |

## Offene fachliche Entscheidungen

| Nr. | Frage | Benötigt bis | Ansprechpartner |
| --- | --- | --- | --- |
| E2 | Welche Hagebau-/Verbandssysteme liefern Stammdaten (DATANORM, BMEcat, PRICAT) und in welcher Version? | Phase 6 | Einkauf / Verband |
| E3 | Führendes System je Datenbereich im Parallelbetrieb (Artikel, Preise, Bestände). | vor Phase 7 | Geschäftsführung |
| E4 | ✅ Entschieden am 08.12.2026: **automatisch fortlaufend**. Bleibt die Artikelnummer beim Anlegen leer, vergibt das System die nächste freie Nummer (Start hinter der höchsten vorhandenen rein numerischen Nummer, mindestens 100000; belegte Nummern werden übersprungen). Manuelle Eingabe und importierte Nummern bleiben möglich. | – | Stammdatenpflege |
| E5 | Regeln für negative Bestände (erlauben, warnen, sperren – je Warengruppe?) – Vorgabe siehe A16 | Phase 3 | Marktleitung |
| E6 | Freigabeprozess (Vier-Augen-Prinzip) für welche Änderungen: Preise, Auslistung, Inventurdifferenzen ab Betrag X? – Vorgaben siehe A14, A17 | Phase 2 | Marktleitung |
| E7 | Wo werden Produktbilder, Sicherheitsdatenblätter und Lieferscheine gespeichert (lokal, S3-kompatibler Speicher)? Aufbewahrungsfristen? | Phase 1 (Dokumente) | IT / Datenschutz |
| E8 | Werden mehrere Organisationen (z. B. Schwesterunternehmen) in einer Instanz betrieben? | Phase 1 (Ende) | Geschäftsführung |
| E11 | Werden elektronische Preisschilder (ESL) eingesetzt, und welches System? | Phase 6 | Marktleitung / IT |
| E12 | Wer gibt Bestellungen frei (Marktleitung, Geschäftsführung, je Warengruppe)? Die Grenze ist entschieden: ab 2.500 € netto (10.12.2026). Vorgabe bis zur Klärung: Marktleitung, siehe A21 | Phase 4 | Geschäftsführung / Marktleitung |
| E10 | Rechtliche Prüfung GoBD/DSGVO (Verfahrensdokumentation, Löschkonzept) durch Steuerberatung/Datenschutzbeauftragte. | vor Produktivstart | extern |

Rechtliche Konformität (GoBD, DSGVO, KassenSichV) wird **nicht** behauptet. Die technischen Vorkehrungen sind in
[12-sicherheitskonzept.md](12-sicherheitskonzept.md) beschrieben und müssen fachlich und rechtlich geprüft werden.
