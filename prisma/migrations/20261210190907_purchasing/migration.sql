-- CreateEnum
CREATE TYPE "PurchaseOrderStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED');

-- AlterTable
ALTER TABLE "goods_receipt_items" ADD COLUMN     "purchase_order_item_id" UUID;

-- AlterTable
ALTER TABLE "goods_receipts" ADD COLUMN     "purchase_order_id" UUID;

-- AlterTable
ALTER TABLE "suppliers" ADD COLUMN     "contact_person" TEXT,
ADD COLUMN     "customer_number" TEXT,
ADD COLUMN     "free_freight_from" DECIMAL(14,4),
ADD COLUMN     "lead_time_days" INTEGER,
ADD COLUMN     "min_order_value" DECIMAL(14,4),
ADD COLUMN     "note" TEXT,
ADD COLUMN     "order_email" TEXT,
ADD COLUMN     "payment_terms" TEXT,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "purchasing_settings" (
    "organization_id" UUID NOT NULL,
    "approval_threshold" DECIMAL(14,4) NOT NULL DEFAULT 2500,
    "demand_window_days" INTEGER NOT NULL DEFAULT 90,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by_id" TEXT,

    CONSTRAINT "purchasing_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "purchase_orders" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "supplier_id" UUID NOT NULL,
    "delivery_location_id" UUID NOT NULL,
    "status" "PurchaseOrderStatus" NOT NULL DEFAULT 'DRAFT',
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "expected_delivery_date" DATE,
    "confirmation_number" TEXT,
    "confirmed_delivery_date" DATE,
    "note" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_id" TEXT NOT NULL,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "submitted_at" TIMESTAMPTZ(3),
    "submitted_by_id" TEXT,
    "submitted_by_name" TEXT,
    "approval_required" BOOLEAN NOT NULL DEFAULT false,
    "approved_at" TIMESTAMPTZ(3),
    "approved_by_id" TEXT,
    "approved_by_name" TEXT,
    "rejection_comment" TEXT,
    "ordered_at" TIMESTAMPTZ(3),
    "ordered_by_name" TEXT,
    "closed_at" TIMESTAMPTZ(3),
    "closed_by_name" TEXT,
    "close_reason" TEXT,

    CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_order_items" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "product_id" UUID NOT NULL,
    "supplier_article_number" TEXT,
    "order_unit_id" UUID NOT NULL,
    "order_unit_factor" DECIMAL(18,6) NOT NULL,
    "order_quantity" DECIMAL(14,3) NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "unit_price" DECIMAL(14,4) NOT NULL,
    "received_quantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "purchase_order_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "purchase_orders_organization_id_status_created_at_idx" ON "purchase_orders"("organization_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "purchase_orders_organization_id_supplier_id_status_idx" ON "purchase_orders"("organization_id", "supplier_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_organization_id_number_key" ON "purchase_orders"("organization_id", "number");

-- CreateIndex
CREATE INDEX "purchase_order_items_product_id_idx" ON "purchase_order_items"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_items_order_id_product_id_key" ON "purchase_order_items"("order_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_items_order_id_line_no_key" ON "purchase_order_items"("order_id", "line_no");

-- CreateIndex
CREATE INDEX "goods_receipt_items_purchase_order_item_id_idx" ON "goods_receipt_items"("purchase_order_item_id");

-- CreateIndex
CREATE INDEX "goods_receipts_purchase_order_id_idx" ON "goods_receipts"("purchase_order_id");

-- AddForeignKey
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_purchase_order_item_id_fkey" FOREIGN KEY ("purchase_order_item_id") REFERENCES "purchase_order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchasing_settings" ADD CONSTRAINT "purchasing_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_delivery_location_id_fkey" FOREIGN KEY ("delivery_location_id") REFERENCES "warehouse_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "purchase_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_order_unit_id_fkey" FOREIGN KEY ("order_unit_id") REFERENCES "product_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ═════════════════════════════════════════════════════════════
-- Regeln, die Prisma nicht abbilden kann (Phase 4: Einkauf und Bestellwesen)
-- ═════════════════════════════════════════════════════════════

ALTER TABLE "suppliers"
  ADD CONSTRAINT "suppliers_order_values_non_negative" CHECK (
    ("min_order_value" IS NULL OR "min_order_value" >= 0) AND ("free_freight_from" IS NULL OR "free_freight_from" >= 0)
  ),
  ADD CONSTRAINT "suppliers_lead_time_range" CHECK ("lead_time_days" IS NULL OR ("lead_time_days" >= 0 AND "lead_time_days" <= 365));

ALTER TABLE "purchasing_settings"
  ADD CONSTRAINT "purchasing_settings_threshold_non_negative" CHECK ("approval_threshold" >= 0),
  ADD CONSTRAINT "purchasing_settings_window_range" CHECK ("demand_window_days" BETWEEN 7 AND 730);

-- ─── Bestellungen ────────────────────────────────────────────
ALTER TABLE "purchase_orders"
  ADD CONSTRAINT "purchase_orders_number_not_empty" CHECK (length(trim("number")) > 0),
  ADD CONSTRAINT "purchase_orders_source_valid" CHECK ("source" IN ('MANUAL', 'SUGGESTION')),
  -- Vier-Augen-Prinzip: wer übermittelt, darf eine freigabepflichtige Bestellung nicht selbst freigeben
  ADD CONSTRAINT "purchase_orders_four_eyes" CHECK (
    NOT "approval_required" OR "approved_by_id" IS NULL OR "approved_by_id" <> "submitted_by_id"
  ),
  ADD CONSTRAINT "purchase_orders_approved_consistent" CHECK (
    "status" IN ('DRAFT', 'PENDING_APPROVAL') OR ("status" = 'CANCELLED' AND "approved_at" IS NULL)
    OR ("approved_at" IS NOT NULL AND (NOT "approval_required" OR "approved_by_id" IS NOT NULL))
  );

-- Bestellungen werden nicht gelöscht; der Status folgt dem festgelegten Ablauf
CREATE OR REPLACE FUNCTION mueller_purchase_order_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Bestellungen dürfen nicht gelöscht werden';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'DRAFT' AND NEW.status IN ('PENDING_APPROVAL', 'APPROVED', 'CANCELLED'))
    OR (OLD.status = 'PENDING_APPROVAL' AND NEW.status IN ('DRAFT', 'APPROVED', 'CANCELLED'))
    OR (OLD.status = 'APPROVED' AND NEW.status IN ('ORDERED', 'CANCELLED'))
    OR (OLD.status = 'ORDERED' AND NEW.status IN ('PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED'))
    OR (OLD.status = 'PARTIALLY_RECEIVED' AND NEW.status IN ('ORDERED', 'RECEIVED', 'CLOSED'))
    OR (OLD.status = 'RECEIVED' AND NEW.status IN ('ORDERED', 'PARTIALLY_RECEIVED'))
  ) THEN
    RAISE EXCEPTION 'Unzulässiger Statuswechsel der Bestellung: % -> %', OLD.status, NEW.status;
  END IF;
  IF OLD.status NOT IN ('DRAFT', 'PENDING_APPROVAL') AND (
    NEW.supplier_id IS DISTINCT FROM OLD.supplier_id OR NEW.number IS DISTINCT FROM OLD.number
  ) THEN
    RAISE EXCEPTION 'Lieferant und Nummer einer freigegebenen Bestellung sind unveränderlich';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "purchase_orders_guard"
  BEFORE UPDATE OR DELETE ON "purchase_orders"
  FOR EACH ROW EXECUTE FUNCTION mueller_purchase_order_guard();

-- Menge in Basiseinheit = Bestellmenge × Faktor (exakt, ohne Rundung)
ALTER TABLE "purchase_order_items"
  ADD CONSTRAINT "purchase_order_items_quantities" CHECK (
    "order_quantity" > 0 AND "order_unit_factor" > 0 AND "quantity" > 0 AND "received_quantity" >= 0 AND "unit_price" >= 0
  ),
  ADD CONSTRAINT "purchase_order_items_base_quantity" CHECK ("quantity" = "order_quantity" * "order_unit_factor"),
  ADD CONSTRAINT "purchase_order_items_line_positive" CHECK ("line_no" > 0);

-- Positionen sind nur im Entwurf änderbar; danach wird nur noch die gelieferte Menge fortgeschrieben
CREATE OR REPLACE FUNCTION mueller_purchase_order_item_guard() RETURNS trigger AS $$
DECLARE
  order_status "PurchaseOrderStatus";
BEGIN
  SELECT status INTO order_status FROM purchase_orders WHERE id = COALESCE(NEW.order_id, OLD.order_id);
  IF TG_OP = 'DELETE' THEN
    IF order_status <> 'DRAFT' THEN
      RAISE EXCEPTION 'Positionen einer übermittelten Bestellung dürfen nicht gelöscht werden';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF order_status <> 'DRAFT' THEN
      RAISE EXCEPTION 'Positionen können nur im Entwurf hinzugefügt werden';
    END IF;
    RETURN NEW;
  END IF;
  IF order_status <> 'DRAFT' AND (
    NEW.order_id IS DISTINCT FROM OLD.order_id OR NEW.product_id IS DISTINCT FROM OLD.product_id
    OR NEW.order_quantity IS DISTINCT FROM OLD.order_quantity OR NEW.quantity IS DISTINCT FROM OLD.quantity
    OR NEW.order_unit_id IS DISTINCT FROM OLD.order_unit_id OR NEW.order_unit_factor IS DISTINCT FROM OLD.order_unit_factor
    OR NEW.unit_price IS DISTINCT FROM OLD.unit_price OR NEW.line_no IS DISTINCT FROM OLD.line_no
  ) THEN
    RAISE EXCEPTION 'Positionen einer übermittelten Bestellung sind unveränderlich (nur die Liefermenge wird fortgeschrieben)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "purchase_order_items_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "purchase_order_items"
  FOR EACH ROW EXECUTE FUNCTION mueller_purchase_order_item_guard();
