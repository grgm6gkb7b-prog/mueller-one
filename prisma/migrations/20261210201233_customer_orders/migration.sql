-- CreateEnum
CREATE TYPE "CustomerType" AS ENUM ('PRIVATE', 'BUSINESS');

-- CreateEnum
CREATE TYPE "CustomerOrderStatus" AS ENUM ('QUOTE', 'DRAFT', 'CONFIRMED', 'READY', 'PARTIALLY_DELIVERED', 'COMPLETED', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "FulfillmentType" AS ENUM ('PICKUP', 'DELIVERY');

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "customer_order_id" UUID;

-- AlterTable
ALTER TABLE "stock_reservations" ADD COLUMN     "customer_order_id" UUID,
ADD COLUMN     "customer_order_item_id" UUID,
ADD COLUMN     "goods_receipt_id" UUID;

-- CreateTable
CREATE TABLE "customers" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "customer_number" TEXT NOT NULL,
    "type" "CustomerType" NOT NULL DEFAULT 'PRIVATE',
    "name" TEXT NOT NULL,
    "contact_person" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "street" TEXT,
    "postal_code" TEXT,
    "city" TEXT,
    "country" TEXT NOT NULL DEFAULT 'DE',
    "vat_id" TEXT,
    "note" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_orders" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "status" "CustomerOrderStatus" NOT NULL,
    "fulfillment" "FulfillmentType" NOT NULL DEFAULT 'PICKUP',
    "requested_date" DATE,
    "quote_valid_until" DATE,
    "delivery_address" TEXT,
    "customer_reference" TEXT,
    "note" TEXT,
    "internal_note" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_id" TEXT NOT NULL,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "confirmed_at" TIMESTAMPTZ(3),
    "confirmed_by_name" TEXT,
    "ready_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "closed_by_name" TEXT,
    "close_reason" TEXT,

    CONSTRAINT "customer_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_order_items" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "unit_price" DECIMAL(14,4) NOT NULL,
    "list_price" DECIMAL(14,4),
    "discount_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "tax_rate_percent" DECIMAL(5,2) NOT NULL,
    "delivered_quantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "customer_order_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "customers_organization_id_name_idx" ON "customers"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "customers_organization_id_customer_number_key" ON "customers"("organization_id", "customer_number");

-- CreateIndex
CREATE INDEX "customer_orders_organization_id_status_created_at_idx" ON "customer_orders"("organization_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "customer_orders_organization_id_customer_id_idx" ON "customer_orders"("organization_id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_orders_organization_id_number_key" ON "customer_orders"("organization_id", "number");

-- CreateIndex
CREATE INDEX "customer_order_items_product_id_idx" ON "customer_order_items"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_order_items_order_id_product_id_key" ON "customer_order_items"("order_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_order_items_order_id_line_no_key" ON "customer_order_items"("order_id", "line_no");

-- CreateIndex
CREATE INDEX "purchase_orders_customer_order_id_idx" ON "purchase_orders"("customer_order_id");

-- CreateIndex
CREATE INDEX "stock_reservations_customer_order_item_id_status_idx" ON "stock_reservations"("customer_order_item_id", "status");

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_customer_order_id_fkey" FOREIGN KEY ("customer_order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_customer_order_item_id_fkey" FOREIGN KEY ("customer_order_item_id") REFERENCES "customer_order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_customer_order_id_fkey" FOREIGN KEY ("customer_order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_orders" ADD CONSTRAINT "customer_orders_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_orders" ADD CONSTRAINT "customer_orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_orders" ADD CONSTRAINT "customer_orders_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_order_items" ADD CONSTRAINT "customer_order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_order_items" ADD CONSTRAINT "customer_order_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ═════════════════════════════════════════════════════════════
-- Regeln, die Prisma nicht abbilden kann (Phase 5: Kunden und Kundenaufträge)
-- ═════════════════════════════════════════════════════════════

-- Bestellungen können aus einem Kundenauftrag entstehen (Sonderbeschaffung)
ALTER TABLE "purchase_orders" DROP CONSTRAINT "purchase_orders_source_valid";
ALTER TABLE "purchase_orders"
  ADD CONSTRAINT "purchase_orders_source_valid" CHECK ("source" IN ('MANUAL', 'SUGGESTION', 'CUSTOMER_ORDER')),
  ADD CONSTRAINT "purchase_orders_customer_order_consistent" CHECK (("source" = 'CUSTOMER_ORDER') = ("customer_order_id" IS NOT NULL));

-- Reservierungen für einen Kundenauftrag nennen immer Auftrag und Position
ALTER TABLE "stock_reservations"
  ADD CONSTRAINT "stock_reservations_customer_order_consistent" CHECK (("customer_order_id" IS NULL) = ("customer_order_item_id" IS NULL));

-- ─── Kunden ──────────────────────────────────────────────────
ALTER TABLE "customers"
  ADD CONSTRAINT "customers_number_not_empty" CHECK (length(trim("customer_number")) > 0),
  ADD CONSTRAINT "customers_name_not_empty" CHECK (length(trim("name")) > 0);

-- Unscharfe Suche nach Name und Ort
CREATE INDEX "customers_name_trgm_idx" ON "customers" USING GIN ("name" gin_trgm_ops);

-- Kunden werden nicht gelöscht, sondern deaktiviert
CREATE TRIGGER "customers_no_delete"
  BEFORE DELETE ON "customers"
  FOR EACH ROW EXECUTE FUNCTION mueller_prevent_delete();

-- ─── Kundenaufträge ──────────────────────────────────────────
ALTER TABLE "customer_orders"
  ADD CONSTRAINT "customer_orders_number_not_empty" CHECK (length(trim("number")) > 0),
  ADD CONSTRAINT "customer_orders_confirmed_consistent" CHECK (
    "status" IN ('QUOTE', 'DRAFT') OR ("status" = 'CANCELLED' AND "confirmed_at" IS NULL) OR "confirmed_at" IS NOT NULL
  ),
  ADD CONSTRAINT "customer_orders_closed_consistent" CHECK (("status" IN ('CLOSED', 'CANCELLED')) = ("closed_at" IS NOT NULL));

-- Aufträge werden nicht gelöscht; der Status folgt dem festgelegten Ablauf
CREATE OR REPLACE FUNCTION mueller_customer_order_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Kundenaufträge dürfen nicht gelöscht werden';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'QUOTE' AND NEW.status IN ('DRAFT', 'CONFIRMED', 'READY', 'CANCELLED'))
    OR (OLD.status = 'DRAFT' AND NEW.status IN ('CONFIRMED', 'READY', 'CANCELLED'))
    OR (OLD.status = 'CONFIRMED' AND NEW.status IN ('DRAFT', 'READY', 'PARTIALLY_DELIVERED', 'COMPLETED', 'CANCELLED'))
    OR (OLD.status = 'READY' AND NEW.status IN ('DRAFT', 'CONFIRMED', 'PARTIALLY_DELIVERED', 'COMPLETED', 'CANCELLED'))
    OR (OLD.status = 'PARTIALLY_DELIVERED' AND NEW.status IN ('COMPLETED', 'CLOSED'))
  ) THEN
    RAISE EXCEPTION 'Unzulässiger Statuswechsel des Kundenauftrags: % -> %', OLD.status, NEW.status;
  END IF;
  IF NEW.number IS DISTINCT FROM OLD.number OR NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    RAISE EXCEPTION 'Nummer und Organisation eines Kundenauftrags sind unveränderlich';
  END IF;
  IF OLD.status NOT IN ('QUOTE', 'DRAFT') AND NEW.customer_id IS DISTINCT FROM OLD.customer_id THEN
    RAISE EXCEPTION 'Der Kunde eines bestätigten Auftrags ist unveränderlich';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "customer_orders_guard"
  BEFORE UPDATE OR DELETE ON "customer_orders"
  FOR EACH ROW EXECUTE FUNCTION mueller_customer_order_guard();

ALTER TABLE "customer_order_items"
  ADD CONSTRAINT "customer_order_items_values" CHECK (
    "quantity" > 0 AND "unit_price" >= 0 AND ("list_price" IS NULL OR "list_price" >= 0)
    AND "discount_percent" >= 0 AND "discount_percent" <= 100 AND "tax_rate_percent" >= 0
  ),
  -- Es kann nie mehr ausgegeben werden, als bestellt ist
  ADD CONSTRAINT "customer_order_items_delivered_range" CHECK ("delivered_quantity" >= 0 AND "delivered_quantity" <= "quantity"),
  ADD CONSTRAINT "customer_order_items_line_positive" CHECK ("line_no" > 0);

-- Positionen sind nur im Angebot und in der Erfassung änderbar; danach wird nur die ausgegebene Menge fortgeschrieben
CREATE OR REPLACE FUNCTION mueller_customer_order_item_guard() RETURNS trigger AS $$
DECLARE
  order_status "CustomerOrderStatus";
BEGIN
  SELECT status INTO order_status FROM customer_orders WHERE id = COALESCE(NEW.order_id, OLD.order_id);
  IF TG_OP = 'DELETE' THEN
    IF order_status NOT IN ('QUOTE', 'DRAFT') THEN
      RAISE EXCEPTION 'Positionen eines bestätigten Kundenauftrags dürfen nicht gelöscht werden';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF order_status NOT IN ('QUOTE', 'DRAFT') THEN
      RAISE EXCEPTION 'Positionen können nur im Angebot oder in der Erfassung hinzugefügt werden';
    END IF;
    RETURN NEW;
  END IF;
  IF order_status NOT IN ('QUOTE', 'DRAFT') AND (
    NEW.order_id IS DISTINCT FROM OLD.order_id OR NEW.product_id IS DISTINCT FROM OLD.product_id
    OR NEW.quantity IS DISTINCT FROM OLD.quantity OR NEW.unit_price IS DISTINCT FROM OLD.unit_price
    OR NEW.discount_percent IS DISTINCT FROM OLD.discount_percent OR NEW.tax_rate_percent IS DISTINCT FROM OLD.tax_rate_percent
    OR NEW.line_no IS DISTINCT FROM OLD.line_no
  ) THEN
    RAISE EXCEPTION 'Positionen eines bestätigten Kundenauftrags sind unveränderlich (nur die ausgegebene Menge wird fortgeschrieben)';
  END IF;
  IF order_status IN ('QUOTE', 'DRAFT') AND NEW.delivered_quantity <> 0 THEN
    RAISE EXCEPTION 'Aus einem unbestätigten Auftrag kann keine Ware ausgegeben werden';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "customer_order_items_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "customer_order_items"
  FOR EACH ROW EXECUTE FUNCTION mueller_customer_order_item_guard();
