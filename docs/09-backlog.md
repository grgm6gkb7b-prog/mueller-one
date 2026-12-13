# Product Backlog

Priorität: **M** = Must, **S** = Should, **C** = Could. Status: ✅ erledigt, 🟡 in Arbeit/teilweise, ⏳ offen.

## Epic PIM – Artikelstamm (Phase 1)

| ID | User Story | Prio | Status |
| --- | --- | :-: | :-: |
| B-PIM-01 | Als Stammdatenpfleger möchte ich Artikel anlegen und bearbeiten, damit der Artikelstamm aktuell ist. | M | ✅ |
| B-PIM-02 | Als Mitarbeiter möchte ich Artikel per Text oder Barcode finden. | M | ✅ |
| B-PIM-03 | Als Stammdatenpfleger möchte ich Artikel aus CSV/Excel importieren und vorher prüfen. | M | ✅ |
| B-PIM-04 | Als Stammdatenpfleger möchte ich Produktbilder und Sicherheitsdatenblätter hochladen. | M | ⏳ |
| B-PIM-05 | Als Stammdatenpfleger möchte ich Varianten (Farbe, Länge) eines Artikels verwalten. | S | ⏳ |
| B-PIM-06 | Als Verkäufer möchte ich Ersatz- und Alternativartikel sehen. | S | ⏳ |
| B-PIM-07 | Als Stammdatenpfleger möchte ich Warengruppen anlegen und umhängen. | M | ⏳ |
| B-PIM-08 | Als Marktleitung möchte ich mehrere Artikel gleichzeitig ändern (Massenänderung mit Vorschau). | S | ⏳ |
| B-PIM-09 | Als Stammdatenpfleger möchte ich eine Arbeitsliste „mangelhafte Stammdaten“ abarbeiten. | S | 🟡 (Filter vorhanden) |
| B-PIM-10 | Automatischer Nummernkreis für neue Artikelnummern (nach Entscheidung E4). | C | ⏳ |

## Epic ADM – Zugang und Organisation (Phase 1)

| ID | User Story | Prio | Status |
| --- | --- | :-: | :-: |
| B-ADM-01 | Anmeldung mit E-Mail und Passwort, ohne Selbstregistrierung | M | ✅ |
| B-ADM-02 | Rollen- und Rechteprüfung serverseitig | M | ✅ |
| B-ADM-03 | Benutzer anlegen, sperren, Rollen zuweisen in der Oberfläche | M | ✅ |
| B-ADM-04 | MFA (TOTP) für privilegierte Rollen | M | ✅ |
| B-ADM-05 | Standorte, Lager und Lagerplätze pflegen | M | ⏳ |
| B-ADM-06 | Passwort zurücksetzen per E-Mail (Mailversand klären) | S | ⏳ |
| B-ADM-07 | Standortbezogene Rollen | S | ⏳ |

## Epic SUP – Lieferanten (Phase 1/4)

| ID | User Story | Prio | Status |
| --- | --- | :-: | :-: |
| B-SUP-01 | Mehrere Lieferanten mit Lieferantenartikelnummer und Listen-EK je Artikel | M | ✅ |
| B-SUP-02 | Lieferantenstamm anlegen und pflegen (Supplier Center) | M | ✅ |
| B-SUP-03 | ~~Konditionen, Staffeln, Boni~~ erledigt 13.12.2026 ([15](15-einkauf-bestellwesen.md#konditionen-staffeln-aktionspreise-jahresbonus)) | M | ✅ |
| B-SUP-04 | ~~Lieferantenbewertung~~ erledigt 13.12.2026 ([15](15-einkauf-bestellwesen.md#lieferantenbewertung)) | C | ✅ |

## Epic UX – Bedienung

| ID | User Story | Prio | Status |
| --- | --- | :-: | :-: |
| B-UX-01 | Einklappbare Navigation, Befehlspalette, Dunkelmodus, Tastaturbedienung | M | ✅ |
| B-UX-02 | Konfigurierbare Tabellenspalten, gespeicherte Filteransichten (lokal) | M | ✅ |
| B-UX-03 | Ansichten serverseitig je Benutzer speichern und teilen | S | ⏳ |
| B-UX-04 | Individuell konfigurierbare Dashboards | S | ⏳ |
| B-UX-05 | Übersetzungsschicht (i18n) für weitere Sprachen | C | ⏳ |
| B-UX-06 | Gruppierung in Tabellen | C | ⏳ |

## Epic QA – Qualität und Betrieb

| ID | User Story | Prio | Status |
| --- | --- | :-: | :-: |
| B-QA-01 | Unit-, Integrations- und E2E-Tests im Build | M | ✅ (lokal), CI-Workflow ⏳ |
| B-QA-02 | Barrierefreiheitsprüfung automatisiert | S | ✅ |
| B-QA-03 | Backup und Restore-Test | M | ⏳ |
| B-QA-04 | Lasttest Artikelsuche 500.000 Artikel | M | ⏳ |
| B-QA-05 | Monitoring, Alarmierung, strukturierte Logs | M | ⏳ |
| B-QA-06 | Prüfung der Migrations-Engine im Container-Ziel `migrate` (in der Build-Umgebung ohne Paketquellen nicht prüfbar) | S | ⏳ |

## Folgephasen (Auszug)

| ID | Epic | Prio | Phase |
| --- | --- | :-: | :-: |
| B-PRC-* | Preiskalkulation, Preishistorie, zeitgesteuerte Preise, Freigaben – **umgesetzt** (Kasse nur Test-CSV) | M | 2 |
| B-LBL-* | Label Studio, PDF-Druck, Druckwarteschlange – **umgesetzt** (ESL nur vorbereitet) | M | 2 |
| B-PRC-10 | Umrechnung Einkaufs-/Preiseinheit in der Kalkulation (A13) | S | 4 |
| B-PRC-11 | Kennzahlen im Control Center: offene Freigaben, negative Margen, überfällige Etiketten | S | 2/6 |
| B-STK-* | Stock Movement Ledger, Bestände, Reservierungen | M | 3 |
| B-GR-* | Wareneingang mit Scanner, Differenzen, Einräum- und Preisschildaufträge | M | 3 |
| B-INV-* | Inventur (Stichtag, permanent, Blindzählung) | M | 3 |
| B-PO-* | Bestellwesen, Bestellvorschlag, Freigabe, Bestellschein, Wareneingang gegen Bestellung – **umgesetzt** | M | 4 |
| B-PO-10 | ~~Rechnungsprüfung Bestellung ↔ Wareneingang ↔ Rechnung~~ erledigt 13.12.2026 ([15](15-einkauf-bestellwesen.md#rechnungsprüfung)); offen: DATEV-Übergabe | M | 4/6 |
| B-PO-11 | Bestellschein per E-Mail versenden, EDI ORDERS/ORDRSP | S | 6 |
| B-PO-12 | Lieferantenretoure aus Bestellung/Wareneingang | S | 5 |
| B-CUS-* | Kunden, Angebote, Kundenaufträge mit Reservierung, Fehlware bestellen, Ausgabe – **umgesetzt** | S | 5 |
| B-CUS-10 | Kundenretouren mit Gutschrift und Bestandsbuchung | S | 5 |
| B-CUS-11 | Click & Collect (Online-Bestellung, Abholbenachrichtigung per E-Mail/SMS) | C | 5/6 |
| B-CUS-12 | Bezahlung, Anzahlung und Rechnung über die Kasse bzw. Kundenkonto (Kassenzahlung umgesetzt; Anzahlung, Rechnung, Kundenkonto offen) | M | 6 |
| B-CUS-13 | Frist für nicht abgeholte Ware mit Erinnerung (A27) | C | 5 |
| B-CUS-14 | Freigabe von Rabatten ab Schwellenwert | C | 5 |
| B-CUS-15 | Löschung bzw. Anonymisierung von Kundendaten (E10) | M | vor Produktivstart |
| B-RET-* | Kunden- und Lieferantenretouren mit Bestandsbuchung, Gutschrift und Belegen – **umgesetzt** | M | 5 |
| B-RET-10 | Erstattung an der Kasse mit Bonbezug (Erstattung umgesetzt, Bonbezug offen) | M | 6 |
| B-POS-20 | DSFinV-K 3.0 (Pflicht 2029), TSE-Zertifikate im Export, Anzahlungen als Anzahlungseinstellung/-auflösung (nach Klärung E10) | M | vor 2029 |
| B-RET-11 | Geprüfte Ware aus „gesperrt“ direkt aus der Retoure freigeben oder abschreiben | S | 5 |
| B-RET-12 | Gutschriften mit Rechnungsprüfung und Buchhaltung abgleichen (DATEV) | S | 6 |
| B-SPC-* | Flächenmanagement mit Marktplan, Regalen, Platzierungen und Facing-Hinweisen – **umgesetzt** | S | 5 |
| B-SPC-10 | Planogramm als PDF für die Filiale (Ansicht je Regal und Boden) | S | 6 |
| B-SPC-11 | Artikelmaße im Stamm, Bodenhöhen und Prüfung der Füllhöhe | C | 6 |
| B-SPC-12 | Grafischer Planeditor (Ziehen und Ablegen) und Vorgaben der Facing-Regeln in der Oberfläche | C | 6 |
| B-ASM-* | Sortimentssteuerung ABC/XYZ aus Absatzdaten, Langsamdreher – **umgesetzt** | S | 5 |
| B-ASM-10 | ABC nach Deckungsbeitrag aus Kassenumsätzen | S | 6 |
| B-ASM-11 | Dispositionsparameter (Sicherheitsbestand) aus der Klasse vorschlagen | C | 6 |
| B-ASM-12 | Analyse je Markt, nächtliche Vorberechnung für große Sortimente | C | 6 |
| B-BI-* | KPI-Katalog, Analysen, Drill-down | S | 6 |
| B-INT-* | Kasse, EANCOM, DATANORM, BMEcat, DATEV | M | 6 |
| B-AI-* | Retail AI mit kontrollierten Analysefunktionen | C | 6 |
