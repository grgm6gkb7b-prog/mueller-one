-- CreateEnum
CREATE TYPE "NegativeStockPolicy" AS ENUM ('ALLOW', 'WARN', 'BLOCK');

-- CreateEnum
CREATE TYPE "ReceiptLabelMode" AS ENUM ('NONE', 'NEW_ITEMS', 'ALL');

-- CreateEnum
CREATE TYPE "StockBucket" AS ENUM ('UNRESTRICTED', 'RESERVED', 'BLOCKED', 'DAMAGED');

-- CreateEnum
CREATE TYPE "StockPostingType" AS ENUM ('OPENING_BALANCE', 'GOODS_RECEIPT', 'SALE', 'CUSTOMER_RETURN', 'SUPPLIER_RETURN', 'TRANSFER', 'WRITE_OFF', 'BREAKAGE', 'THEFT', 'INVENTORY_ADJUSTMENT', 'RESERVATION', 'RESERVATION_RELEASE', 'STATUS_CHANGE', 'PACK_CONVERSION', 'DISPLAY_BREAKDOWN', 'REVERSAL');

-- CreateEnum
CREATE TYPE "ReservationStatus" AS ENUM ('ACTIVE', 'RELEASED', 'CONSUMED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "GoodsReceiptStatus" AS ENUM ('DRAFT', 'POSTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PutawayStatus" AS ENUM ('OPEN', 'DONE');

-- CreateEnum
CREATE TYPE "InventoryKind" AS ENUM ('FULL', 'PARTIAL');

-- CreateEnum
CREATE TYPE "InventorySessionStatus" AS ENUM ('COUNTING', 'POSTED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "LabelJobSource" ADD VALUE 'GOODS_RECEIPT';

-- AlterTable
ALTER TABLE "label_print_jobs" ADD COLUMN     "goods_receipt_id" UUID;

-- CreateTable
CREATE TABLE "number_sequences" (
    "organization_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "last_value" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "number_sequences_pkey" PRIMARY KEY ("organization_id","key")
);

-- CreateTable
CREATE TABLE "inventory_settings" (
    "organization_id" UUID NOT NULL,
    "negative_stock_policy" "NegativeStockPolicy" NOT NULL DEFAULT 'WARN',
    "receipt_label_mode" "ReceiptLabelMode" NOT NULL DEFAULT 'NEW_ITEMS',
    "audit_approval_threshold" DECIMAL(14,4) NOT NULL DEFAULT 500,
    "default_receiving_location_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by_id" TEXT,

    CONSTRAINT "inventory_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "stock_postings" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "type" "StockPostingType" NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "source_type" TEXT NOT NULL,
    "source_id" UUID,
    "reason" TEXT,
    "note" TEXT,
    "reversal_of_id" UUID,
    "warnings" JSONB NOT NULL DEFAULT '[]',
    "posted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" TEXT NOT NULL,
    "created_by_name" TEXT NOT NULL,

    CONSTRAINT "stock_postings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movements" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "posting_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "product_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "bucket" "StockBucket" NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "posted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_balances" (
    "organization_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "bucket" "StockBucket" NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_balances_pkey" PRIMARY KEY ("product_id","location_id","bucket")
);

-- CreateTable
CREATE TABLE "stock_reservations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "status" "ReservationStatus" NOT NULL DEFAULT 'ACTIVE',
    "reference" TEXT NOT NULL,
    "note" TEXT,
    "expires_at" TIMESTAMPTZ(3),
    "created_by_id" TEXT NOT NULL,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),
    "closed_by_name" TEXT,
    "close_reason" TEXT,

    CONSTRAINT "stock_reservations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goods_receipts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "supplier_id" UUID NOT NULL,
    "delivery_note_number" TEXT NOT NULL,
    "delivery_note_date" DATE,
    "purchase_order_reference" TEXT,
    "location_id" UUID NOT NULL,
    "status" "GoodsReceiptStatus" NOT NULL DEFAULT 'DRAFT',
    "note" TEXT,
    "differences" JSONB NOT NULL DEFAULT '[]',
    "posting_id" UUID,
    "reversal_posting_id" UUID,
    "label_job_id" UUID,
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

    CONSTRAINT "goods_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goods_receipt_items" (
    "id" UUID NOT NULL,
    "receipt_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "expected_quantity" DECIMAL(14,3),
    "received_quantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "damaged_quantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "is_unexpected" BOOLEAN NOT NULL DEFAULT false,
    "rejected" BOOLEAN NOT NULL DEFAULT false,
    "scan_count" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "goods_receipt_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "putaway_tasks" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "receipt_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "status" "PutawayStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "done_at" TIMESTAMPTZ(3),
    "done_by_name" TEXT,

    CONSTRAINT "putaway_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_sessions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" "InventoryKind" NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "category_id" UUID,
    "blind" BOOLEAN NOT NULL DEFAULT true,
    "cutoff_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "InventorySessionStatus" NOT NULL DEFAULT 'COUNTING',
    "note" TEXT,
    "difference_value" DECIMAL(14,4),
    "posting_id" UUID,
    "created_by_id" TEXT NOT NULL,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "posted_at" TIMESTAMPTZ(3),
    "posted_by_id" TEXT,
    "posted_by_name" TEXT,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_name" TEXT,

    CONSTRAINT "inventory_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_session_locations" (
    "session_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,

    CONSTRAINT "inventory_session_locations_pkey" PRIMARY KEY ("session_id","location_id")
);

-- CreateTable
CREATE TABLE "inventory_items" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "book_quantity" DECIMAL(14,3) NOT NULL,
    "unit_cost" DECIMAL(14,4),
    "count_round" INTEGER NOT NULL DEFAULT 1,
    "counted_quantity" DECIMAL(14,3),
    "added_during_count" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "inventory_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_counts" (
    "id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "round" INTEGER NOT NULL,
    "mode" TEXT NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "result_quantity" DECIMAL(14,3) NOT NULL,
    "counted_by_id" TEXT NOT NULL,
    "counted_by_name" TEXT NOT NULL,
    "counted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_counts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stock_postings_reversal_of_id_key" ON "stock_postings"("reversal_of_id");

-- CreateIndex
CREATE INDEX "stock_postings_organization_id_posted_at_idx" ON "stock_postings"("organization_id", "posted_at");

-- CreateIndex
CREATE INDEX "stock_postings_organization_id_source_type_source_id_idx" ON "stock_postings"("organization_id", "source_type", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_postings_organization_id_idempotency_key_key" ON "stock_postings"("organization_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "stock_movements_organization_id_product_id_posted_at_idx" ON "stock_movements"("organization_id", "product_id", "posted_at");

-- CreateIndex
CREATE INDEX "stock_movements_location_id_product_id_idx" ON "stock_movements"("location_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movements_posting_id_line_no_key" ON "stock_movements"("posting_id", "line_no");

-- CreateIndex
CREATE INDEX "stock_balances_organization_id_product_id_idx" ON "stock_balances"("organization_id", "product_id");

-- CreateIndex
CREATE INDEX "stock_balances_location_id_idx" ON "stock_balances"("location_id");

-- CreateIndex
CREATE INDEX "stock_reservations_organization_id_status_expires_at_idx" ON "stock_reservations"("organization_id", "status", "expires_at");

-- CreateIndex
CREATE INDEX "stock_reservations_organization_id_product_id_status_idx" ON "stock_reservations"("organization_id", "product_id", "status");

-- CreateIndex
CREATE INDEX "goods_receipts_organization_id_status_created_at_idx" ON "goods_receipts"("organization_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "goods_receipts_organization_id_number_key" ON "goods_receipts"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "goods_receipt_items_receipt_id_product_id_key" ON "goods_receipt_items"("receipt_id", "product_id");

-- CreateIndex
CREATE INDEX "putaway_tasks_organization_id_status_created_at_idx" ON "putaway_tasks"("organization_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "inventory_sessions_organization_id_status_idx" ON "inventory_sessions"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_sessions_organization_id_number_key" ON "inventory_sessions"("organization_id", "number");

-- CreateIndex
CREATE INDEX "inventory_session_locations_location_id_idx" ON "inventory_session_locations"("location_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_items_session_id_product_id_location_id_key" ON "inventory_items"("session_id", "product_id", "location_id");

-- CreateIndex
CREATE INDEX "inventory_counts_item_id_idx" ON "inventory_counts"("item_id");

-- AddForeignKey
ALTER TABLE "number_sequences" ADD CONSTRAINT "number_sequences_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_settings" ADD CONSTRAINT "inventory_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_postings" ADD CONSTRAINT "stock_postings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_postings" ADD CONSTRAINT "stock_postings_reversal_of_id_fkey" FOREIGN KEY ("reversal_of_id") REFERENCES "stock_postings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_posting_id_fkey" FOREIGN KEY ("posting_id") REFERENCES "stock_postings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "warehouse_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "warehouse_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "warehouse_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "warehouse_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "goods_receipts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "warehouse_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "putaway_tasks" ADD CONSTRAINT "putaway_tasks_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "putaway_tasks" ADD CONSTRAINT "putaway_tasks_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "goods_receipts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "putaway_tasks" ADD CONSTRAINT "putaway_tasks_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "putaway_tasks" ADD CONSTRAINT "putaway_tasks_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "warehouse_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_sessions" ADD CONSTRAINT "inventory_sessions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_sessions" ADD CONSTRAINT "inventory_sessions_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_session_locations" ADD CONSTRAINT "inventory_session_locations_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "inventory_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_session_locations" ADD CONSTRAINT "inventory_session_locations_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "warehouse_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "inventory_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "warehouse_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ═════════════════════════════════════════════════════════════
-- Regeln, die Prisma nicht abbilden kann (Phase 3: Bestand, Wareneingang, Inventur)
-- ═════════════════════════════════════════════════════════════

ALTER TABLE "number_sequences" ADD CONSTRAINT "number_sequences_non_negative" CHECK ("last_value" >= 0);
ALTER TABLE "inventory_settings" ADD CONSTRAINT "inventory_settings_threshold_non_negative" CHECK ("audit_approval_threshold" >= 0);

-- ─── Stock Movement Ledger ───────────────────────────────────
ALTER TABLE "stock_postings"
  ADD CONSTRAINT "stock_postings_reversal_consistent" CHECK (("type" = 'REVERSAL') = ("reversal_of_id" IS NOT NULL)),
  ADD CONSTRAINT "stock_postings_key_not_empty" CHECK (length(trim("idempotency_key")) > 0);
ALTER TABLE "stock_movements"
  ADD CONSTRAINT "stock_movements_quantity_not_zero" CHECK ("quantity" <> 0);

-- Belege und Zeilen sind unveränderlich: kein UPDATE, kein DELETE (Korrektur nur per Gegenbuchung)
CREATE TRIGGER "stock_postings_immutable"
  BEFORE UPDATE OR DELETE ON "stock_postings"
  FOR EACH ROW EXECUTE FUNCTION mueller_prevent_modification();
CREATE TRIGGER "stock_movements_immutable"
  BEFORE UPDATE OR DELETE ON "stock_movements"
  FOR EACH ROW EXECUTE FUNCTION mueller_prevent_modification();

-- Zeile und Beleg müssen zur selben Organisation gehören
CREATE OR REPLACE FUNCTION mueller_stock_movement_check() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM stock_postings p WHERE p.id = NEW.posting_id AND p.organization_id = NEW.organization_id) THEN
    RAISE EXCEPTION 'Buchungszeile und Beleg gehören zu unterschiedlichen Organisationen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "stock_movements_check"
  BEFORE INSERT ON "stock_movements"
  FOR EACH ROW EXECUTE FUNCTION mueller_stock_movement_check();

-- Bestände werden ausschließlich aus dem Ledger fortgeschrieben (atomar, ohne verlorene Updates:
-- UPDATE bzw. INSERT … ON CONFLICT sperrt die Bestandszeile bis zum Ende der Transaktion)
CREATE OR REPLACE FUNCTION mueller_stock_movement_apply() RETURNS trigger AS $$
BEGIN
  -- Erst fortschreiben, nur bei fehlender Zeile anlegen (CHECK-Constraints prüfen sonst die Einfügezeile)
  UPDATE stock_balances SET quantity = quantity + NEW.quantity, updated_at = NEW.posted_at
  WHERE product_id = NEW.product_id AND location_id = NEW.location_id AND bucket = NEW.bucket;
  IF NOT FOUND THEN
    INSERT INTO stock_balances (organization_id, product_id, location_id, bucket, quantity, updated_at)
    VALUES (NEW.organization_id, NEW.product_id, NEW.location_id, NEW.bucket, NEW.quantity, NEW.posted_at)
    ON CONFLICT (product_id, location_id, bucket)
    DO UPDATE SET quantity = stock_balances.quantity + EXCLUDED.quantity, updated_at = EXCLUDED.updated_at;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "stock_movements_apply"
  AFTER INSERT ON "stock_movements"
  FOR EACH ROW EXECUTE FUNCTION mueller_stock_movement_apply();

-- Direkte Änderungen an stock_balances (außerhalb des Ledger-Triggers) sind verboten
CREATE OR REPLACE FUNCTION mueller_stock_balance_guard() RETURNS trigger AS $$
BEGIN
  IF pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'Bestände dürfen nur über Buchungen im Ledger (stock_movements) geändert werden';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "stock_balances_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "stock_balances"
  FOR EACH ROW EXECUTE FUNCTION mueller_stock_balance_guard();

-- Reservierter, gesperrter und beschädigter Bestand können nie negativ werden.
-- Freier Bestand darf je nach Einstellung negativ werden (Entscheidung E5).
ALTER TABLE "stock_balances"
  ADD CONSTRAINT "stock_balances_bucket_non_negative" CHECK ("bucket" = 'UNRESTRICTED' OR "quantity" >= 0);

-- ─── Reservierungen ──────────────────────────────────────────
ALTER TABLE "stock_reservations"
  ADD CONSTRAINT "stock_reservations_quantity_positive" CHECK ("quantity" > 0),
  ADD CONSTRAINT "stock_reservations_closed_consistent" CHECK (("status" = 'ACTIVE') = ("closed_at" IS NULL));

CREATE OR REPLACE FUNCTION mueller_stock_reservation_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Reservierungen dürfen nicht gelöscht werden';
  END IF;
  IF OLD.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Die Reservierung ist bereits abgeschlossen';
  END IF;
  IF NEW.product_id IS DISTINCT FROM OLD.product_id OR NEW.location_id IS DISTINCT FROM OLD.location_id
     OR NEW.quantity IS DISTINCT FROM OLD.quantity OR NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    RAISE EXCEPTION 'Artikel, Lagerplatz und Menge einer Reservierung sind unveränderlich';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "stock_reservations_guard"
  BEFORE UPDATE OR DELETE ON "stock_reservations"
  FOR EACH ROW EXECUTE FUNCTION mueller_stock_reservation_guard();

-- ─── Wareneingang ────────────────────────────────────────────
-- Ein Lieferschein eines Lieferanten kann nur einmal (nicht verworfen) erfasst werden
CREATE UNIQUE INDEX "goods_receipts_delivery_note_unique"
  ON "goods_receipts" ("organization_id", "supplier_id", lower(trim("delivery_note_number")))
  WHERE "status" <> 'CANCELLED';
ALTER TABLE "goods_receipts"
  ADD CONSTRAINT "goods_receipts_delivery_note_not_empty" CHECK (length(trim("delivery_note_number")) > 0),
  ADD CONSTRAINT "goods_receipts_posted_consistent" CHECK (("status" = 'DRAFT') OR ("status" = 'CANCELLED') OR ("posting_id" IS NOT NULL AND "posted_at" IS NOT NULL));

CREATE OR REPLACE FUNCTION mueller_goods_receipt_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Wareneingänge dürfen nicht gelöscht werden';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'DRAFT' AND NEW.status IN ('POSTED', 'CANCELLED'))
    OR (OLD.status = 'POSTED' AND NEW.status = 'CANCELLED')
  ) THEN
    RAISE EXCEPTION 'Unzulässiger Statuswechsel des Wareneingangs: % -> %', OLD.status, NEW.status;
  END IF;
  IF OLD.status <> 'DRAFT' AND (
    NEW.supplier_id IS DISTINCT FROM OLD.supplier_id OR NEW.delivery_note_number IS DISTINCT FROM OLD.delivery_note_number
    OR NEW.differences IS DISTINCT FROM OLD.differences OR NEW.posting_id IS DISTINCT FROM OLD.posting_id
  ) THEN
    RAISE EXCEPTION 'Ein gebuchter Wareneingang kann nicht mehr geändert werden';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "goods_receipts_guard"
  BEFORE UPDATE OR DELETE ON "goods_receipts"
  FOR EACH ROW EXECUTE FUNCTION mueller_goods_receipt_guard();

ALTER TABLE "goods_receipt_items"
  ADD CONSTRAINT "goods_receipt_items_quantities" CHECK (
    "received_quantity" >= 0 AND "damaged_quantity" >= 0 AND ("expected_quantity" IS NULL OR "expected_quantity" >= 0) AND "scan_count" >= 0
  );

-- Positionen sind nur im Status "in Erfassung" änderbar
CREATE OR REPLACE FUNCTION mueller_goods_receipt_item_guard() RETURNS trigger AS $$
DECLARE
  receipt_status "GoodsReceiptStatus";
BEGIN
  SELECT status INTO receipt_status FROM goods_receipts WHERE id = COALESCE(NEW.receipt_id, OLD.receipt_id);
  IF receipt_status <> 'DRAFT' THEN
    RAISE EXCEPTION 'Positionen eines gebuchten oder verworfenen Wareneingangs sind unveränderlich';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "goods_receipt_items_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "goods_receipt_items"
  FOR EACH ROW EXECUTE FUNCTION mueller_goods_receipt_item_guard();

ALTER TABLE "putaway_tasks"
  ADD CONSTRAINT "putaway_tasks_quantity_positive" CHECK ("quantity" > 0),
  ADD CONSTRAINT "putaway_tasks_done_consistent" CHECK (("status" = 'DONE') = ("done_at" IS NOT NULL));
CREATE TRIGGER "putaway_tasks_no_delete"
  BEFORE DELETE ON "putaway_tasks"
  FOR EACH ROW EXECUTE FUNCTION mueller_prevent_delete();

-- ─── Inventur ────────────────────────────────────────────────
CREATE TRIGGER "inventory_sessions_no_delete"
  BEFORE DELETE ON "inventory_sessions"
  FOR EACH ROW EXECUTE FUNCTION mueller_prevent_delete();

CREATE OR REPLACE FUNCTION mueller_inventory_session_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND OLD.status <> 'COUNTING' THEN
    RAISE EXCEPTION 'Die Inventur ist bereits abgeschlossen';
  END IF;
  IF NEW.cutoff_at IS DISTINCT FROM OLD.cutoff_at OR NEW.warehouse_id IS DISTINCT FROM OLD.warehouse_id OR NEW.kind IS DISTINCT FROM OLD.kind THEN
    RAISE EXCEPTION 'Stichtag, Lager und Art einer Inventur sind unveränderlich';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "inventory_sessions_guard"
  BEFORE UPDATE ON "inventory_sessions"
  FOR EACH ROW EXECUTE FUNCTION mueller_inventory_session_guard();

CREATE TRIGGER "inventory_session_locations_immutable"
  BEFORE UPDATE OR DELETE ON "inventory_session_locations"
  FOR EACH ROW EXECUTE FUNCTION mueller_prevent_modification();

ALTER TABLE "inventory_items"
  ADD CONSTRAINT "inventory_items_quantities" CHECK (("counted_quantity" IS NULL OR "counted_quantity" >= 0) AND "count_round" >= 1);

-- Zählpositionen sind nur während der laufenden Zählung änderbar; der Buchbestand zum Stichtag nie
CREATE OR REPLACE FUNCTION mueller_inventory_item_guard() RETURNS trigger AS $$
DECLARE
  session_status "InventorySessionStatus";
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Inventurpositionen dürfen nicht gelöscht werden';
  END IF;
  SELECT status INTO session_status FROM inventory_sessions WHERE id = NEW.session_id;
  IF session_status <> 'COUNTING' THEN
    RAISE EXCEPTION 'Die Inventur ist abgeschlossen; Zählungen sind nicht mehr möglich';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.book_quantity IS DISTINCT FROM OLD.book_quantity OR NEW.unit_cost IS DISTINCT FROM OLD.unit_cost
     OR NEW.product_id IS DISTINCT FROM OLD.product_id OR NEW.location_id IS DISTINCT FROM OLD.location_id) THEN
    RAISE EXCEPTION 'Der Buchbestand zum Stichtag ist unveränderlich';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "inventory_items_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "inventory_items"
  FOR EACH ROW EXECUTE FUNCTION mueller_inventory_item_guard();

ALTER TABLE "inventory_counts"
  ADD CONSTRAINT "inventory_counts_values" CHECK ("quantity" >= 0 AND "result_quantity" >= 0 AND "mode" IN ('SET', 'ADD') AND "round" >= 1);
CREATE TRIGGER "inventory_counts_immutable"
  BEFORE UPDATE OR DELETE ON "inventory_counts"
  FOR EACH ROW EXECUTE FUNCTION mueller_prevent_modification();

-- ─── Druckaufträge aus dem Wareneingang ──────────────────────
CREATE INDEX "label_print_jobs_goods_receipt_idx" ON "label_print_jobs" ("goods_receipt_id") WHERE "goods_receipt_id" IS NOT NULL;
