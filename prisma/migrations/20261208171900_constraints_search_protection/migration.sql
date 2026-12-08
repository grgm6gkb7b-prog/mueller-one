-- MÜLLER ONE: Fachliche Constraints, Suchindizes und Löschschutz
-- Diese Regeln lassen sich im Prisma-Schema nicht ausdrücken und werden daher als SQL gepflegt.

-- 1) Schnelle unscharfe Artikelsuche (Ziel: < 1 s bei 500.000 Artikeln)
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX "products_name_trgm_idx"
  ON "products" USING GIN ("name" gin_trgm_ops);
CREATE INDEX "products_article_number_trgm_idx"
  ON "products" USING GIN ("article_number" gin_trgm_ops);
CREATE INDEX "products_brand_trgm_idx"
  ON "products" USING GIN ("brand" gin_trgm_ops);
CREATE INDEX "products_manufacturer_article_number_idx"
  ON "products" ("organization_id", "manufacturer_article_number");

-- 2) Fachliche Prüfregeln
ALTER TABLE "products"
  ADD CONSTRAINT "products_article_number_not_blank" CHECK (length(btrim("article_number")) > 0),
  ADD CONSTRAINT "products_name_not_blank" CHECK (length(btrim("name")) > 0),
  ADD CONSTRAINT "products_quality_score_range" CHECK ("quality_score" BETWEEN 0 AND 100),
  ADD CONSTRAINT "products_stock_params_non_negative" CHECK (
    coalesce("min_stock", 0) >= 0 AND coalesce("safety_stock", 0) >= 0 AND coalesce("target_stock", 0) >= 0
  ),
  ADD CONSTRAINT "products_replenishment_days_non_negative" CHECK (coalesce("replenishment_days", 0) >= 0),
  ADD CONSTRAINT "products_packaging_quantity_positive" CHECK ("packaging_quantity" IS NULL OR "packaging_quantity" > 0),
  ADD CONSTRAINT "products_deposit_amount_non_negative" CHECK ("deposit_amount" IS NULL OR "deposit_amount" >= 0),
  ADD CONSTRAINT "products_version_positive" CHECK ("version" >= 1);

ALTER TABLE "unit_conversions"
  ADD CONSTRAINT "unit_conversions_factor_positive" CHECK ("factor" > 0),
  ADD CONSTRAINT "unit_conversions_distinct_units" CHECK ("from_unit_id" <> "to_unit_id");

ALTER TABLE "product_relations"
  ADD CONSTRAINT "product_relations_not_self" CHECK ("product_id" <> "related_product_id");

ALTER TABLE "product_variants"
  ADD CONSTRAINT "product_variants_not_self" CHECK ("parent_product_id" <> "variant_product_id");

ALTER TABLE "tax_codes"
  ADD CONSTRAINT "tax_codes_rate_range" CHECK ("rate_percent" >= 0 AND "rate_percent" < 100);

ALTER TABLE "supplier_products"
  ADD CONSTRAINT "supplier_products_price_non_negative" CHECK ("list_purchase_price" IS NULL OR "list_purchase_price" >= 0),
  ADD CONSTRAINT "supplier_products_moq_positive" CHECK ("min_order_quantity" IS NULL OR "min_order_quantity" > 0);

-- Genau ein Haupt-Barcode je Artikel
CREATE UNIQUE INDEX "product_barcodes_one_primary_per_product"
  ON "product_barcodes" ("product_id") WHERE "is_primary";

-- 3) Unveränderliches Änderungsprotokoll (Audit Log)
CREATE OR REPLACE FUNCTION mueller_prevent_modification() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Tabelle % ist schreibgeschützt: % ist nicht erlaubt', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "audit_logs_no_update"
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION mueller_prevent_modification();

-- 4) Löschschutz für Artikelstamm: Artikel werden ausgelistet (status = DELISTED), nicht gelöscht.
CREATE OR REPLACE FUNCTION mueller_prevent_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Löschen in % ist nicht erlaubt. Bitte Status auf "ausgelistet" setzen.', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "products_no_delete"
  BEFORE DELETE ON "products"
  FOR EACH ROW EXECUTE FUNCTION mueller_prevent_delete();
