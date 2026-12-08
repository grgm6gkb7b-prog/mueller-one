# Fachliche Domänenstruktur

Jede Domäne besitzt ihre Tabellen und Regeln. Andere Domänen greifen nur über deren Service-Funktionen zu, nicht
direkt auf fremde Tabellen (Ausnahme: lesende Berichte in der BI-Domäne).

| Domäne | Modul (Navigation) | Verantwortung | Besitzt (Tabellen) | Nutzt |
| --- | --- | --- | --- | --- |
| Identity & Access | Administration | Anmeldung, Benutzer, Rollen, Rechte, Organisationen | users, sessions, accounts, roles, permissions | – |
| Organisation | Administration | Märkte, Lager, Lagerplätze | organizations, stores, warehouses, warehouse_locations | – |
| Product Information | Product Intelligence | Artikelstamm, Barcodes, Einheiten, Warengruppen, Datenqualität | products, product_*, unit_conversions, tax_codes | Organisation |
| Supplier | Supplier Center | Lieferantenstamm, Lieferantenartikel, Konditionen | suppliers, supplier_products, supplier_conditions | Product |
| Pricing | Pricing, Label Studio | Kalkulation, Preise, Preisschilder | price_lists, price_history, label_* | Product, Supplier |
| Inventory | Inventory Management, Inventory Audit | Bestände, Ledger, Reservierungen, Inventur | stock_*, inventory_* | Product, Organisation |
| Procurement | Procurement, Disposition, Goods Receiving | Bestellungen, Bestellvorschläge, Wareneingang | purchase_*, goods_receipt_* | Product, Supplier, Inventory |
| Sales & Customers | Customer Center, Order Management, Returns | Kunden, Aufträge, Retouren, Kassendaten | customers, customer_order_*, sales_transaction_* | Product, Pricing, Inventory |
| Assortment & Space | Assortment, Space, Promotion Center | Sortimentssteuerung, Regalplätze, Aktionen | promotions, (shelf_*) | Product, Sales |
| Workflow | Workflow Center | Aufgaben, Freigaben, Eskalationen | tasks, approval_requests | alle |
| Integration | Integration Hub | Adapter, Importe, Fehlerwarteschlangen | integration_jobs, import_batches | alle |
| Analytics & AI | Business Intelligence, Retail AI | KPI-Katalog, Analysen, KI-Assistent | (lesend) | alle (lesend) |
| Audit | querschnittlich | unveränderliches Änderungsprotokoll | audit_logs | alle |

Code-Struktur: `src/modules/<domäne>/` mit `schema.ts` (Validierung), `service.ts` (Anwendungsfälle),
weitere Fachdateien (z. B. `quality.ts`, `gtin.ts`, `import/`). Aktuell umgesetzt: `products`.
