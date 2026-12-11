-- CreateEnum
CREATE TYPE "ReturnReason" AS ENUM ('DEFECT', 'WRONG_ITEM', 'NOT_NEEDED', 'DAMAGED', 'OVERSTOCK', 'RECALL', 'OTHER');

-- CreateEnum
CREATE TYPE "ReturnCondition" AS ENUM ('RESALEABLE', 'INSPECT', 'DAMAGED');

-- CreateEnum
CREATE TYPE "CustomerReturnStatus" AS ENUM ('DRAFT', 'POSTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SupplierReturnStatus" AS ENUM ('DRAFT', 'SHIPPED', 'CREDITED', 'CANCELLED');


-- CreateTable
CREATE TABLE "customer_returns" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "store_id" UUID NOT NULL,
    "customer_id" UUID,
    "customer_order_id" UUID,
    "customer_name" TEXT,
    "status" "CustomerReturnStatus" NOT NULL DEFAULT 'DRAFT',
    "note" TEXT,
    "posting_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_id" TEXT NOT NULL,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "posted_at" TIMESTAMPTZ(3),
    "posted_by_name" TEXT,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_name" TEXT,
    "cancel_reason" TEXT,

    CONSTRAINT "customer_returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_return_items" (
    "id" UUID NOT NULL,
    "return_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "product_id" UUID NOT NULL,
    "customer_order_item_id" UUID,
    "quantity" DECIMAL(14,3) NOT NULL,
    "unit_price" DECIMAL(14,4) NOT NULL,
    "reason" "ReturnReason" NOT NULL,
    "condition" "ReturnCondition" NOT NULL,
    "location_id" UUID NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "customer_return_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_returns" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "supplier_id" UUID NOT NULL,
    "goods_receipt_id" UUID,
    "status" "SupplierReturnStatus" NOT NULL DEFAULT 'DRAFT',
    "rma_number" TEXT,
    "note" TEXT,
    "posting_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_id" TEXT NOT NULL,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "shipped_at" TIMESTAMPTZ(3),
    "shipped_by_name" TEXT,
    "credit_note_number" TEXT,
    "credited_amount" DECIMAL(14,2),
    "credited_at" TIMESTAMPTZ(3),
    "credited_by_name" TEXT,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_name" TEXT,
    "cancel_reason" TEXT,

    CONSTRAINT "supplier_returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_return_items" (
    "id" UUID NOT NULL,
    "return_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "product_id" UUID NOT NULL,
    "goods_receipt_item_id" UUID,
    "quantity" DECIMAL(14,3) NOT NULL,
    "unit_price" DECIMAL(14,4) NOT NULL,
    "reason" "ReturnReason" NOT NULL,
    "location_id" UUID NOT NULL,
    "bucket" "StockBucket" NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "supplier_return_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "customer_returns_organization_id_status_created_at_idx" ON "customer_returns"("organization_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "customer_returns_customer_order_id_idx" ON "customer_returns"("customer_order_id");

-- CreateIndex
CREATE INDEX "customer_returns_customer_id_idx" ON "customer_returns"("customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_returns_organization_id_number_key" ON "customer_returns"("organization_id", "number");

-- CreateIndex
CREATE INDEX "customer_return_items_customer_order_item_id_idx" ON "customer_return_items"("customer_order_item_id");

-- CreateIndex
CREATE INDEX "customer_return_items_product_id_idx" ON "customer_return_items"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_return_items_return_id_line_no_key" ON "customer_return_items"("return_id", "line_no");

-- CreateIndex
CREATE INDEX "supplier_returns_organization_id_status_created_at_idx" ON "supplier_returns"("organization_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "supplier_returns_goods_receipt_id_idx" ON "supplier_returns"("goods_receipt_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_returns_organization_id_number_key" ON "supplier_returns"("organization_id", "number");

-- CreateIndex
CREATE INDEX "supplier_return_items_goods_receipt_item_id_idx" ON "supplier_return_items"("goods_receipt_item_id");

-- CreateIndex
CREATE INDEX "supplier_return_items_product_id_idx" ON "supplier_return_items"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_return_items_return_id_line_no_key" ON "supplier_return_items"("return_id", "line_no");

-- AddForeignKey
ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_customer_order_id_fkey" FOREIGN KEY ("customer_order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_return_items" ADD CONSTRAINT "customer_return_items_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "customer_returns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_return_items" ADD CONSTRAINT "customer_return_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_return_items" ADD CONSTRAINT "customer_return_items_customer_order_item_id_fkey" FOREIGN KEY ("customer_order_item_id") REFERENCES "customer_order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_return_items" ADD CONSTRAINT "customer_return_items_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "warehouse_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_returns" ADD CONSTRAINT "supplier_returns_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_returns" ADD CONSTRAINT "supplier_returns_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_returns" ADD CONSTRAINT "supplier_returns_goods_receipt_id_fkey" FOREIGN KEY ("goods_receipt_id") REFERENCES "goods_receipts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_return_items" ADD CONSTRAINT "supplier_return_items_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "supplier_returns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_return_items" ADD CONSTRAINT "supplier_return_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_return_items" ADD CONSTRAINT "supplier_return_items_goods_receipt_item_id_fkey" FOREIGN KEY ("goods_receipt_item_id") REFERENCES "goods_receipt_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_return_items" ADD CONSTRAINT "supplier_return_items_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "warehouse_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ─── Fachliche Regeln (Retouren) ─────────────────────────────
ALTER TABLE "customer_returns"
  ADD CONSTRAINT "customer_returns_posted_consistent" CHECK ((status = 'POSTED') = (posted_at IS NOT NULL AND posting_id IS NOT NULL)),
  ADD CONSTRAINT "customer_returns_cancelled_consistent" CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL));
ALTER TABLE "customer_return_items"
  ADD CONSTRAINT "customer_return_items_values" CHECK (quantity > 0 AND unit_price >= 0 AND line_no > 0);

ALTER TABLE "supplier_returns"
  ADD CONSTRAINT "supplier_returns_shipped_consistent" CHECK ((status IN ('SHIPPED', 'CREDITED')) = (shipped_at IS NOT NULL AND posting_id IS NOT NULL)),
  ADD CONSTRAINT "supplier_returns_credited_consistent" CHECK ((status = 'CREDITED') = (credited_at IS NOT NULL AND credited_amount IS NOT NULL)),
  ADD CONSTRAINT "supplier_returns_cancelled_consistent" CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL)),
  ADD CONSTRAINT "supplier_returns_credit_amount" CHECK (credited_amount IS NULL OR credited_amount >= 0);
ALTER TABLE "supplier_return_items"
  ADD CONSTRAINT "supplier_return_items_values" CHECK (quantity > 0 AND unit_price >= 0 AND line_no > 0),
  ADD CONSTRAINT "supplier_return_items_bucket" CHECK (bucket IN ('UNRESTRICTED', 'BLOCKED', 'DAMAGED'));

-- Kopf: erlaubte Statuswechsel, nie löschen, Nummer und Bezug fest
CREATE OR REPLACE FUNCTION mueller_customer_return_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Kundenretouren dürfen nicht gelöscht werden';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status = 'DRAFT' AND NEW.status IN ('POSTED', 'CANCELLED')) THEN
    RAISE EXCEPTION 'Unzulässiger Statuswechsel der Kundenretoure: % -> %', OLD.status, NEW.status;
  END IF;
  IF NEW.number IS DISTINCT FROM OLD.number OR NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    RAISE EXCEPTION 'Nummer und Organisation einer Kundenretoure sind unveränderlich';
  END IF;
  IF OLD.status <> 'DRAFT' AND (NEW.customer_id IS DISTINCT FROM OLD.customer_id OR NEW.customer_order_id IS DISTINCT FROM OLD.customer_order_id OR NEW.store_id IS DISTINCT FROM OLD.store_id) THEN
    RAISE EXCEPTION 'Eine gebuchte oder stornierte Kundenretoure ist unveränderlich';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "customer_returns_guard" BEFORE UPDATE OR DELETE ON "customer_returns"
  FOR EACH ROW EXECUTE FUNCTION mueller_customer_return_guard();

CREATE OR REPLACE FUNCTION mueller_supplier_return_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Lieferantenretouren dürfen nicht gelöscht werden';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'DRAFT' AND NEW.status IN ('SHIPPED', 'CANCELLED'))
    OR (OLD.status = 'SHIPPED' AND NEW.status = 'CREDITED')
  ) THEN
    RAISE EXCEPTION 'Unzulässiger Statuswechsel der Lieferantenretoure: % -> %', OLD.status, NEW.status;
  END IF;
  IF NEW.number IS DISTINCT FROM OLD.number OR NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    RAISE EXCEPTION 'Nummer und Organisation einer Lieferantenretoure sind unveränderlich';
  END IF;
  IF OLD.status <> 'DRAFT' AND (NEW.supplier_id IS DISTINCT FROM OLD.supplier_id OR NEW.goods_receipt_id IS DISTINCT FROM OLD.goods_receipt_id) THEN
    RAISE EXCEPTION 'Lieferant und Wareneingang einer versendeten Lieferantenretoure sind unveränderlich';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "supplier_returns_guard" BEFORE UPDATE OR DELETE ON "supplier_returns"
  FOR EACH ROW EXECUTE FUNCTION mueller_supplier_return_guard();

-- Positionen nur im Entwurf änderbar
CREATE OR REPLACE FUNCTION mueller_return_item_guard() RETURNS trigger AS $$
DECLARE
  head_status text;
BEGIN
  IF TG_TABLE_NAME = 'customer_return_items' THEN
    SELECT status::text INTO head_status FROM customer_returns WHERE id = COALESCE(NEW.return_id, OLD.return_id);
  ELSE
    SELECT status::text INTO head_status FROM supplier_returns WHERE id = COALESCE(NEW.return_id, OLD.return_id);
  END IF;
  IF head_status <> 'DRAFT' THEN
    RAISE EXCEPTION 'Positionen einer Retoure sind nur im Entwurf änderbar';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.return_id IS DISTINCT FROM OLD.return_id THEN
    RAISE EXCEPTION 'Positionen können nicht in eine andere Retoure verschoben werden';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "customer_return_items_guard" BEFORE INSERT OR UPDATE OR DELETE ON "customer_return_items"
  FOR EACH ROW EXECUTE FUNCTION mueller_return_item_guard();
CREATE TRIGGER "supplier_return_items_guard" BEFORE INSERT OR UPDATE OR DELETE ON "supplier_return_items"
  FOR EACH ROW EXECUTE FUNCTION mueller_return_item_guard();
