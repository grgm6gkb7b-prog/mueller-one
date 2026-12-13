-- Einkaufskonditionen (B-SUP-03): Staffelpreise, befristete EK, Jahresboni

-- CreateEnum
CREATE TYPE "SupplierConditionKind" AS ENUM ('TIER_PRICE', 'BONUS');

-- CreateTable
CREATE TABLE "supplier_conditions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "kind" "SupplierConditionKind" NOT NULL,
    "product_id" UUID,
    "min_quantity" DECIMAL(14,3),
    "net_price" DECIMAL(14,4),
    "threshold_amount" DECIMAL(14,2),
    "percent" DECIMAL(5,2),
    "valid_from" DATE,
    "valid_to" DATE,
    "note" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" TEXT NOT NULL,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(3),
    "ended_by_name" TEXT,
    "end_reason" TEXT,

    CONSTRAINT "supplier_conditions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "supplier_conditions_supplier_id_kind_is_active_idx" ON "supplier_conditions"("supplier_id", "kind", "is_active");

-- CreateIndex
CREATE INDEX "supplier_conditions_product_id_idx" ON "supplier_conditions"("product_id");

-- AddForeignKey
ALTER TABLE "supplier_conditions" ADD CONSTRAINT "supplier_conditions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_conditions" ADD CONSTRAINT "supplier_conditions_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_conditions" ADD CONSTRAINT "supplier_conditions_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Inhaltliche Prüfungen je Art
ALTER TABLE "supplier_conditions"
  ADD CONSTRAINT "supplier_conditions_tier_price" CHECK (
    "kind" <> 'TIER_PRICE' OR (
      "product_id" IS NOT NULL AND "min_quantity" IS NOT NULL AND "min_quantity" >= 0
      AND "net_price" IS NOT NULL AND "net_price" >= 0 AND "threshold_amount" IS NULL AND "percent" IS NULL
    )
  ),
  ADD CONSTRAINT "supplier_conditions_bonus" CHECK (
    "kind" <> 'BONUS' OR (
      "product_id" IS NULL AND "min_quantity" IS NULL AND "net_price" IS NULL
      AND "threshold_amount" IS NOT NULL AND "threshold_amount" >= 0
      AND "percent" IS NOT NULL AND "percent" > 0 AND "percent" <= 100
      AND "valid_from" IS NOT NULL AND "valid_to" IS NOT NULL
    )
  ),
  ADD CONSTRAINT "supplier_conditions_validity" CHECK ("valid_from" IS NULL OR "valid_to" IS NULL OR "valid_to" >= "valid_from"),
  ADD CONSTRAINT "supplier_conditions_ended" CHECK ("is_active" = ("ended_at" IS NULL));

-- Konditionen werden nicht gelöscht; geändert wird nur das Beenden (einmalig)
CREATE OR REPLACE FUNCTION mueller_supplier_condition_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Einkaufskonditionen dürfen nicht gelöscht werden';
  END IF;
  IF NOT OLD.is_active THEN
    RAISE EXCEPTION 'Eine beendete Kondition ist unveränderlich';
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id
    OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.product_id IS DISTINCT FROM OLD.product_id
    OR NEW.min_quantity IS DISTINCT FROM OLD.min_quantity OR NEW.net_price IS DISTINCT FROM OLD.net_price
    OR NEW.threshold_amount IS DISTINCT FROM OLD.threshold_amount OR NEW.percent IS DISTINCT FROM OLD.percent
    OR NEW.valid_from IS DISTINCT FROM OLD.valid_from OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'Einkaufskonditionen sind unveränderlich; bitte beenden und neu anlegen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "supplier_conditions_guard"
  BEFORE UPDATE OR DELETE ON "supplier_conditions"
  FOR EACH ROW EXECUTE FUNCTION mueller_supplier_condition_guard();
