# Datenmodell und ER-Diagramm

Das Schema liegt in `prisma/schema.prisma`, Änderungen erfolgen ausschließlich über versionierte Migrationen in
`prisma/migrations`. Regeln, die Prisma nicht abbilden kann, stehen als SQL in der Migration
`20261208171900_constraints_search_protection`.

## Grundsätze

- Primärschlüssel: interne UUIDs (Version 7, zeitlich sortierbar). GTIN, Artikel- und Lieferantennummern sind
  fachliche Schlüssel mit Unique-Constraints, aber nie Primärschlüssel.
- Mandantentrennung über `organization_id` in allen fachlichen Tabellen bzw. über die Elternbeziehung.
- Fremdschlüssel mit `ON DELETE RESTRICT` für fachliche Daten. Ausnahmen (Cascade) nur für reine
  Zuordnungstabellen ohne Buchungsbezug (z. B. `role_permissions`, Sitzungen).
- Geld `DECIMAL(14,4)`, Mengen `DECIMAL(14,3)`, Faktoren `DECIMAL(18,6)`, Zeitstempel `timestamptz`.

## Implementiert (Phase 0/1)

```mermaid
erDiagram
  organizations ||--o{ stores : hat
  stores ||--o{ warehouses : hat
  warehouses ||--o{ warehouse_locations : hat
  organizations ||--o{ users : beschäftigt
  users ||--o{ sessions : hat
  users ||--o{ accounts : "meldet sich an über"
  users ||--o| two_factors : "zweiter Faktor"
  users ||--o{ user_roles : hat
  roles ||--o{ user_roles : "zugeordnet in"
  roles ||--o{ role_permissions : gewährt
  permissions ||--o{ role_permissions : "enthalten in"
  organizations ||--o{ roles : definiert

  organizations ||--o{ products : führt
  product_categories ||--o{ product_categories : "Unterwarengruppe"
  product_categories ||--o{ products : gruppiert
  tax_codes ||--o{ products : besteuert
  product_units ||--o{ products : "Basis-/Verkaufs-/Einkaufseinheit"
  products ||--o{ product_barcodes : "hat Barcodes"
  products ||--o{ unit_conversions : "rechnet um"
  products ||--o{ product_variants : "Hauptartikel von"
  products ||--o| product_variants : "ist Variante"
  products ||--o{ product_relations : "Ersatz/Alternative"
  suppliers ||--o{ supplier_products : liefert
  products ||--o{ supplier_products : "bezogen von"
  organizations ||--o{ suppliers : "arbeitet mit"
  organizations ||--o{ audit_logs : protokolliert
  organizations ||--o{ import_batches : importiert
  import_batches ||--o{ import_batch_rows : enthält
  organizations ||--o{ documents : archiviert

  products {
    uuid id PK
    uuid organization_id FK
    text article_number UK "je Organisation"
    text name
    uuid category_id FK
    uuid tax_code_id FK
    uuid base_unit_id FK
    enum status "DRAFT|ACTIVE|PHASE_OUT|BLOCKED|DELISTED"
    enum assortment_type
    decimal min_stock
    decimal safety_stock
    decimal target_stock
    int quality_score "0-100"
    int version "optimistische Sperre"
  }
  product_barcodes {
    uuid id PK
    uuid organization_id FK
    uuid product_id FK
    text code UK "je Organisation"
    enum type "GTIN_8..14|INTERNAL|OTHER"
    bool is_primary "max. 1 je Artikel"
  }
  supplier_products {
    uuid id PK
    uuid supplier_id FK
    uuid product_id FK
    text supplier_article_number
    decimal list_purchase_price
    bool is_preferred
    bool is_active
  }
  audit_logs {
    uuid id PK
    uuid organization_id FK
    text entity_type
    text entity_id
    text action
    jsonb changes "Vorher/Nachher"
    text user_id
    uuid import_batch_id
  }
  import_batches {
    uuid id PK
    text file_sha256 "Dublettenerkennung"
    enum status "UPLOADED|VALIDATED|COMMITTING|COMMITTED|FAILED"
    jsonb mapping
  }
```

### Wichtige Constraints und Indizes

| Tabelle | Regel | Zweck |
| --- | --- | --- |
| `products` | `UNIQUE(organization_id, article_number)` | eindeutige interne Nummer |
| `products` | `CHECK` nicht-leere Nummer/Bezeichnung, Bestandsparameter ≥ 0, VE > 0, Pfand ≥ 0, Score 0–100 | Datenintegrität auch bei Direktzugriff |
| `products` | Trigger `products_no_delete` | Artikel nur auslisten, nie löschen |
| `products` | GIN-Trigramm-Indizes auf `name`, `article_number`, `brand` | schnelle Teilwortsuche |
| `product_barcodes` | `UNIQUE(organization_id, code)` und partieller Unique-Index `(product_id) WHERE is_primary` | keine doppelten Barcodes, genau eine Haupt-GTIN |
| `unit_conversions` | `CHECK factor > 0`, `from_unit <> to_unit` | gültige Gebindeumrechnung |
| `product_relations`, `product_variants` | `CHECK` keine Selbstreferenz | konsistente Beziehungen |
| `audit_logs` | Trigger gegen `UPDATE` und `DELETE` | unveränderliches Änderungsprotokoll |
| `import_batches` | Index `(organization_id, file_sha256)` | Erkennung bereits importierter Dateien |

## Zielmodell (alle Phasen)

Status: ✅ implementiert · 🟡 Struktur angelegt, Funktion folgt · ⏳ geplant (Phase)

| Entität | Status | Kernbeziehungen und Regeln |
| --- | --- | --- |
| organizations, stores, warehouses, warehouse_locations | ✅ / 🟡 | Standortstruktur; `stores` mit optionaler Grundfläche (`floor_width_cm`, `floor_depth_cm`); Pflege-UI folgt |
| users, roles, permissions (+ user_roles, role_permissions) | ✅ | Rechte je Rolle, Rollen je Organisation; MFA-Pflicht je Rolle, Startpasswort-Pflichtwechsel, letzte Anmeldung |
| two_factors | ✅ | TOTP-Schlüssel und Backup-Codes, verschlüsselt (Better Auth), ein Eintrag je Benutzer |
| products, product_variants, product_barcodes, product_categories, product_units, unit_conversions | ✅ | siehe oben |
| suppliers, supplier_products | ✅ (4) | mehrere Lieferanten je Artikel; Lieferant mit Bestellkonditionen (Mindestbestellwert, frachtfrei ab, Lieferzeit, Zahlungsbedingungen), Versionsnummer, `CHECK` Beträge ≥ 0, Lieferzeit 0–365 |
| supplier_conditions | ✅ | Staffel- und Aktionspreise je Artikel, Jahresbonusstufen je Lieferant, Gültigkeitszeitraum; unveränderlich, nur beendbar |
| price_lists, price_history, pricing_settings, product_pricing | ✅ (2) | Zentrale und Marktpreislisten, unveränderliche Preishistorie mit `valid_from/valid_to/effective_from` und Freigabestatus (Trigger), Preisregeln, Kalkulationsvorgaben je Artikel |
| approval_requests | ✅ (2, Preise) | Vier-Augen-Prinzip, `CHECK decided_by_id <> requested_by_id`, nicht löschbar |
| label_templates, label_template_versions, label_print_jobs, label_print_job_items | ✅ (2) | Vorlagen mit unveränderlichen Versionen, Druckaufträge (höchstens ein offener automatischer Auftrag je Preisliste und Tag), nicht löschbar |
| integration_jobs | ✅ (2, Kasse) | Ausgangs-Warteschlange mit `UNIQUE(organization_id, idempotency_key)`; Kassen-Preisänderungen, Export als CSV |
| stock_postings | ✅ (3) | Belegkopf jeder Bestandsbuchung, `UNIQUE(organization_id, idempotency_key)`, Fingerabdruck `request_hash`, Storno über `reversal_of_id` (höchstens einmal), Trigger gegen UPDATE/DELETE |
| stock_balances | ✅ (3) | je Artikel × Lagerplatz × Bestandsart (frei, reserviert, gesperrt, beschädigt); nur per Trigger aus dem Ledger fortgeschrieben, direkte Änderungen werden abgewiesen; `CHECK` reserviert/gesperrt/beschädigt ≥ 0 |
| stock_movements | ✅ (3) | **unveränderliches Ledger** (vorzeichenbehaftete Menge je Bestandsart), Storno nur als Gegenbuchung, Trigger gegen UPDATE/DELETE |
| stock_reservations | ✅ (3/5) | Bezug (Freitext oder Kundenauftrag und -position, `CHECK` beide oder keiner), Herkunft Wareneingang (Phase 5), Ablaufdatum, Status aktiv/aufgelöst/ausgegeben/abgelaufen |
| purchase_orders, purchase_order_items, purchasing_settings | ✅ (4) | Statusworkflow per Trigger (erlaubte Übergänge, nie löschen, Lieferant/Nummer ab Freigabe fest), Vier-Augen-`CHECK` `approved_by_id <> submitted_by_id`, Positionen nur im Entwurf änderbar (Trigger), `CHECK quantity = order_quantity × order_unit_factor`, `UNIQUE(order_id, product_id)`; gelieferte Menge aus dem Wareneingang fortgeschrieben; Bestellart `CUSTOMER_ORDER` mit Bezug zum Kundenauftrag (`CHECK` Bezug genau bei dieser Bestellart) |
| goods_receipts, goods_receipt_items, putaway_tasks | ✅ (3/4) | Lieferschein je Lieferant eindeutig (partieller Unique-Index außer verworfen), optionaler Bezug auf Bestellung und Bestellposition (Phase 4), Differenzprotokoll, Einräumaufgaben; Positionen nur im Entwurf änderbar (Trigger) |
| sales_transactions, sales_transaction_items | ⏳ (5/6) | Import aus externer Kasse, keine eigene TSE |
| customers, customer_orders, customer_order_items | ✅ (5) | Kunden mit lückenloser Kundennummer (`KD-00001`), Versionsnummer, nie löschen (Trigger), `CHECK` USt-IdNr.-Format; Angebote und Aufträge mit Statusworkflow per Trigger (erlaubte Übergänge, nie löschen, Nummer/Mandant fest, Kunde ab Bestätigung fest), `CHECK` Bestätigung/Abschluss konsistent; Positionen nur im Angebot bzw. in Erfassung änderbar (Trigger), `CHECK 0 ≤ delivered_quantity ≤ quantity`, Rabatt 0–100, `UNIQUE(order_id, product_id)` |
| inventory_sessions, inventory_session_locations, inventory_items, inventory_counts, inventory_settings | ✅ (3) | Stichtag mit Buchbestands-Schnappschuss, Blind- und Mehrfachzählung, Sperre der Lagerplätze, unveränderliche Einzelzählungen, Bestandsregeln je Mandant |
| number_sequences | ✅ (3) | lückenlose Belegnummern (WE-2026-00001, INV-2026-0001, BE-2026-00001, KA-2026-00001, KD-00001) |
| customer_returns, customer_return_items, supplier_returns, supplier_return_items | ✅ (5) | Kundenretouren (KR-) und Lieferantenretouren (LR-) mit Grund, Zustand bzw. Bestandsart, Lagerplatz und Preis je Position; Bezug zu Auftrags- bzw. Wareneingangsposition; `CHECK` auf Status/Zeitstempel und Mengen, Trigger für Statuswechsel, Löschschutz und Positionen nur im Entwurf |
| cash_registers, cash_shifts, pos_receipts, pos_receipt_lines, pos_payments | ✅ (5) | Kassen (TSE-Client-ID), Schichten mit Wechselgeld, Soll/Ist und Z-Bon-Kopie, Bons mit TSE-Daten (Belegarten Verkauf, Einlage, Entnahme, Wechselgeld, Kassendifferenz), Positionen (Artikel, Auftragszahlung, Retourenerstattung) und Zahlungen; je Kasse eine offene Schicht und ein offener Bon, je Retourenposition ein Erstattungsanspruch (partielle Unique-Indizes); Trigger: nie löschen, abgeschlossene Bons und Schichten unveränderlich (nur TSE-Daten werden nachgetragen). `organizations` trägt die Unternehmensdaten für den DSFinV-K-Export (Firmenname, Anschrift, Steuernummer, USt-IdNr.) |
| space_fixtures, space_placements | ✅ (5) | Regale je Markt (Typ, Lage, Maße, Drehung, Böden, optional Warengruppe/Lagerplatz) und Platzierungen (Boden, Position, Facings, Stück je Facing, Breite je Facing); `CHECK` auf Geometrie und Werte, Trigger für Boden- und Mandantenprüfung, kein Marktwechsel, keine Bodenreduzierung unter belegte Böden |
| assortment_settings, assortment_runs | ✅ (5) | Vorgaben der ABC/XYZ-Analyse je Mandant (`CHECK` A < B < 100, 0 < X < Y, Zeitraum 3–36, Frist 7–730); Übernahmeprotokoll mit Zeitraum, Vorgaben und Matrix, unveränderlich (Trigger); ABC/XYZ-Klassen selbst stehen am Artikel |
| promotions | ⏳ (5) | Aktionspreise mit Zeitraum |
| tasks | ⏳ (6) | Workflow-Aufgaben (Freigaben für Preise siehe approval_requests) |
| audit_logs | ✅ | für alle Domänen |
| integration_jobs | ⏳ (6) | Wiederholungslogik, Fehlerwarteschlange |
| import_batches (+ rows) | ✅ | Artikelimport; weitere Datenbereiche folgen |
| documents | 🟡 | Metadaten-Tabelle vorhanden, Upload folgt (Backlog B-PIM-04) |

```mermaid
erDiagram
  products ||--o{ stock_balances : "Bestand je Lagerplatz"
  warehouse_locations ||--o{ stock_balances : lagert
  products ||--o{ stock_movements : bewegt
  stock_movements }o--|| goods_receipt_items : "entsteht aus"
  purchase_orders ||--o{ purchase_order_items : enthält
  purchase_order_items ||--o{ goods_receipt_items : "geliefert in"
  goods_receipts ||--o{ goods_receipt_items : enthält
  suppliers ||--o{ purchase_orders : erhält
  supplier_products ||--o{ supplier_conditions : hat
  products ||--o{ price_history : "Preisverlauf"
  price_lists ||--o{ price_history : enthält
  customers ||--o{ customer_orders : bestellt
  customer_orders ||--o{ customer_order_items : enthält
  customer_order_items ||--o{ stock_reservations : reserviert
  customer_orders ||--o{ purchase_orders : "Fehlware bestellt"
  inventory_sessions ||--o{ inventory_counts : erfasst
  inventory_counts }o--|| products : zählt
  label_templates ||--o{ label_print_jobs : druckt
  tasks }o--o| approval_requests : "Freigabe zu"
```

Das Zielmodell wird je Phase konkretisiert und per Migration ergänzt; dieses Dokument wird dabei fortgeschrieben.
