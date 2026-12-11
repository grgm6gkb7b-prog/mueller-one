-- CreateEnum
CREATE TYPE "CashShiftStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "PosReceiptKind" AS ENUM ('SALE', 'CASH_IN', 'CASH_OUT');

-- CreateEnum
CREATE TYPE "PosReceiptStatus" AS ENUM ('OPEN', 'COMPLETED', 'VOIDED');

-- CreateEnum
CREATE TYPE "PosLineKind" AS ENUM ('PRODUCT', 'ORDER_PAYMENT', 'RETURN_REFUND');

-- CreateEnum
CREATE TYPE "PosPaymentMethod" AS ENUM ('CASH', 'CARD');

-- CreateEnum
CREATE TYPE "TseStatus" AS ENUM ('STARTED', 'PENDING', 'SIGNED', 'FAILED');


-- CreateTable
CREATE TABLE "cash_registers" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "location_id" UUID,
    "tse_client_id" UUID NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cash_registers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_shifts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "register_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "CashShiftStatus" NOT NULL DEFAULT 'OPEN',
    "opening_float" DECIMAL(14,2) NOT NULL,
    "opened_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "opened_by_id" TEXT NOT NULL,
    "opened_by_name" TEXT NOT NULL,
    "closed_at" TIMESTAMPTZ(3),
    "closed_by_name" TEXT,
    "expected_cash" DECIMAL(14,2),
    "counted_cash" DECIMAL(14,2),
    "difference" DECIMAL(14,2),
    "close_note" TEXT,
    "report" JSONB,

    CONSTRAINT "cash_shifts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_receipts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "register_id" UUID NOT NULL,
    "shift_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "kind" "PosReceiptKind" NOT NULL DEFAULT 'SALE',
    "status" "PosReceiptStatus" NOT NULL DEFAULT 'OPEN',
    "customer_id" UUID,
    "total_gross" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "change_given" DECIMAL(14,2),
    "note" TEXT,
    "posting_id" UUID,
    "created_by_id" TEXT NOT NULL,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "completed_at" TIMESTAMPTZ(3),
    "voided_at" TIMESTAMPTZ(3),
    "void_reason" TEXT,
    "tse_mode" TEXT NOT NULL,
    "tse_status" "TseStatus" NOT NULL,
    "tse_tx_id" UUID NOT NULL,
    "tse_tx_number" INTEGER,
    "tse_signature_counter" INTEGER,
    "tse_signature" TEXT,
    "tse_algorithm" TEXT,
    "tse_public_key" TEXT,
    "tse_serial" TEXT,
    "tse_client_serial" TEXT,
    "tse_start_at" TIMESTAMPTZ(3),
    "tse_end_at" TIMESTAMPTZ(3),
    "tse_process_type" TEXT,
    "tse_process_data" TEXT,
    "tse_error" TEXT,

    CONSTRAINT "pos_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_receipt_lines" (
    "id" UUID NOT NULL,
    "receipt_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "kind" "PosLineKind" NOT NULL,
    "product_id" UUID,
    "customer_order_id" UUID,
    "customer_return_item_id" UUID,
    "text" TEXT NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "unit_price" DECIMAL(14,4) NOT NULL,
    "discount_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "tax_rate_percent" DECIMAL(5,2) NOT NULL,
    "gross" DECIMAL(14,2) NOT NULL,
    "claim_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_receipt_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_payments" (
    "id" UUID NOT NULL,
    "receipt_id" UUID NOT NULL,
    "method" "PosPaymentMethod" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "tendered" DECIMAL(14,2),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "cash_registers_organization_id_code_key" ON "cash_registers"("organization_id", "code");

-- CreateIndex
CREATE INDEX "cash_shifts_organization_id_opened_at_idx" ON "cash_shifts"("organization_id", "opened_at");

-- CreateIndex
CREATE UNIQUE INDEX "cash_shifts_register_id_number_key" ON "cash_shifts"("register_id", "number");

-- CreateIndex
CREATE INDEX "pos_receipts_shift_id_idx" ON "pos_receipts"("shift_id");

-- CreateIndex
CREATE INDEX "pos_receipts_organization_id_status_created_at_idx" ON "pos_receipts"("organization_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "pos_receipts_organization_id_number_key" ON "pos_receipts"("organization_id", "number");

-- CreateIndex
CREATE INDEX "pos_receipt_lines_customer_order_id_idx" ON "pos_receipt_lines"("customer_order_id");

-- CreateIndex
CREATE INDEX "pos_receipt_lines_product_id_idx" ON "pos_receipt_lines"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_receipt_lines_receipt_id_line_no_key" ON "pos_receipt_lines"("receipt_id", "line_no");

-- CreateIndex
CREATE INDEX "pos_payments_receipt_id_idx" ON "pos_payments"("receipt_id");

-- AddForeignKey
ALTER TABLE "cash_registers" ADD CONSTRAINT "cash_registers_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_registers" ADD CONSTRAINT "cash_registers_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_registers" ADD CONSTRAINT "cash_registers_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "warehouse_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_shifts" ADD CONSTRAINT "cash_shifts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_shifts" ADD CONSTRAINT "cash_shifts_register_id_fkey" FOREIGN KEY ("register_id") REFERENCES "cash_registers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_receipts" ADD CONSTRAINT "pos_receipts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_receipts" ADD CONSTRAINT "pos_receipts_register_id_fkey" FOREIGN KEY ("register_id") REFERENCES "cash_registers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_receipts" ADD CONSTRAINT "pos_receipts_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "cash_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_receipts" ADD CONSTRAINT "pos_receipts_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_receipt_lines" ADD CONSTRAINT "pos_receipt_lines_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "pos_receipts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_receipt_lines" ADD CONSTRAINT "pos_receipt_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_receipt_lines" ADD CONSTRAINT "pos_receipt_lines_customer_order_id_fkey" FOREIGN KEY ("customer_order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_receipt_lines" ADD CONSTRAINT "pos_receipt_lines_customer_return_item_id_fkey" FOREIGN KEY ("customer_return_item_id") REFERENCES "customer_return_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_payments" ADD CONSTRAINT "pos_payments_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "pos_receipts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── Fachliche Regeln (Kasse, Entscheidung E1) ─────────────────

-- Je Kasse höchstens eine offene Schicht und höchstens ein offener Verkaufsbon
CREATE UNIQUE INDEX "cash_shifts_one_open_per_register" ON "cash_shifts"("register_id") WHERE status = 'OPEN';
CREATE UNIQUE INDEX "pos_receipts_one_open_per_register" ON "pos_receipts"("register_id") WHERE status = 'OPEN';
-- Eine Retourenposition wird höchstens einmal erstattet (abgebrochene Bons geben den Anspruch frei)
CREATE UNIQUE INDEX "pos_receipt_lines_one_refund_claim" ON "pos_receipt_lines"("customer_return_item_id") WHERE claim_active AND customer_return_item_id IS NOT NULL;

ALTER TABLE "cash_shifts"
  ADD CONSTRAINT "cash_shifts_closed_consistent" CHECK ((status = 'CLOSED') = (closed_at IS NOT NULL AND expected_cash IS NOT NULL AND counted_cash IS NOT NULL AND difference IS NOT NULL)),
  ADD CONSTRAINT "cash_shifts_values" CHECK (opening_float >= 0 AND number > 0 AND (counted_cash IS NULL OR counted_cash >= 0));
ALTER TABLE "pos_receipts"
  ADD CONSTRAINT "pos_receipts_completed_consistent" CHECK ((status = 'COMPLETED') = (completed_at IS NOT NULL)),
  ADD CONSTRAINT "pos_receipts_voided_consistent" CHECK ((status = 'VOIDED') = (voided_at IS NOT NULL AND void_reason IS NOT NULL)),
  ADD CONSTRAINT "pos_receipts_tse_mode" CHECK (tse_mode IN ('SIMULATION', 'FISKALY')),
  ADD CONSTRAINT "pos_receipts_change" CHECK (change_given IS NULL OR change_given >= 0);
ALTER TABLE "pos_receipt_lines"
  ADD CONSTRAINT "pos_receipt_lines_values" CHECK (quantity > 0 AND unit_price >= 0 AND line_no > 0 AND discount_percent >= 0 AND discount_percent <= 100 AND tax_rate_percent >= 0),
  ADD CONSTRAINT "pos_receipt_lines_refs" CHECK (
    (kind = 'PRODUCT' AND product_id IS NOT NULL AND gross >= 0 AND customer_return_item_id IS NULL)
    OR (kind = 'ORDER_PAYMENT' AND customer_order_id IS NOT NULL AND product_id IS NULL)
    OR (kind = 'RETURN_REFUND' AND customer_return_item_id IS NOT NULL AND gross <= 0)
  );
ALTER TABLE "pos_payments"
  ADD CONSTRAINT "pos_payments_values" CHECK (amount <> 0 AND (tendered IS NULL OR (method = 'CASH' AND tendered >= amount)));

-- Schicht: nie löschen; nur OPEN -> CLOSED; eine geschlossene Schicht ist unveränderlich
CREATE OR REPLACE FUNCTION mueller_cash_shift_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Kassenschichten dürfen nicht gelöscht werden';
  END IF;
  IF OLD.status = 'CLOSED' THEN
    RAISE EXCEPTION 'Eine abgeschlossene Kassenschicht (Z-Bon) ist unveränderlich';
  END IF;
  IF NEW.register_id IS DISTINCT FROM OLD.register_id OR NEW.number IS DISTINCT FROM OLD.number OR NEW.opening_float IS DISTINCT FROM OLD.opening_float OR NEW.opened_at IS DISTINCT FROM OLD.opened_at THEN
    RAISE EXCEPTION 'Kasse, Z-Nummer, Wechselgeld und Öffnungszeit einer Schicht sind unveränderlich';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "cash_shifts_guard" BEFORE UPDATE OR DELETE ON "cash_shifts"
  FOR EACH ROW EXECUTE FUNCTION mueller_cash_shift_guard();

-- Bon: nie löschen; nur OPEN -> COMPLETED/VOIDED; danach nur noch TSE-Daten nachtragen (solange die Signatur aussteht)
CREATE OR REPLACE FUNCTION mueller_pos_receipt_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Kassenbelege dürfen nicht gelöscht werden';
  END IF;
  IF NEW.number IS DISTINCT FROM OLD.number OR NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.register_id IS DISTINCT FROM OLD.register_id
     OR NEW.shift_id IS DISTINCT FROM OLD.shift_id OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.tse_tx_id IS DISTINCT FROM OLD.tse_tx_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Nummer, Kasse, Schicht, Art und TSE-Transaktion eines Kassenbelegs sind unveränderlich';
  END IF;
  IF OLD.status = 'OPEN' THEN
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'Unzulässiger Statuswechsel des Kassenbelegs: % -> %', OLD.status, NEW.status;
  END IF;
  IF OLD.tse_status NOT IN ('STARTED', 'PENDING') THEN
    RAISE EXCEPTION 'Ein abgeschlossener Kassenbeleg ist unveränderlich';
  END IF;
  IF NEW.customer_id IS DISTINCT FROM OLD.customer_id OR NEW.total_gross IS DISTINCT FROM OLD.total_gross OR NEW.change_given IS DISTINCT FROM OLD.change_given
     OR NEW.posting_id IS DISTINCT FROM OLD.posting_id OR NEW.completed_at IS DISTINCT FROM OLD.completed_at OR NEW.voided_at IS DISTINCT FROM OLD.voided_at
     OR NEW.void_reason IS DISTINCT FROM OLD.void_reason OR NEW.note IS DISTINCT FROM OLD.note THEN
    RAISE EXCEPTION 'Ein abgeschlossener Kassenbeleg ist unveränderlich (nur TSE-Daten werden nachgetragen)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "pos_receipts_guard" BEFORE UPDATE OR DELETE ON "pos_receipts"
  FOR EACH ROW EXECUTE FUNCTION mueller_pos_receipt_guard();

-- Positionen und Zahlungen nur im offenen Bon änderbar; beim Abbruch darf nur der Erstattungsanspruch freigegeben werden
CREATE OR REPLACE FUNCTION mueller_pos_child_guard() RETURNS trigger AS $$
DECLARE
  head_status text;
BEGIN
  SELECT status::text INTO head_status FROM pos_receipts WHERE id = COALESCE(NEW.receipt_id, OLD.receipt_id);
  IF head_status <> 'OPEN' THEN
    RAISE EXCEPTION 'Positionen und Zahlungen sind nur im offenen Kassenbeleg änderbar';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.receipt_id IS DISTINCT FROM OLD.receipt_id THEN
    RAISE EXCEPTION 'Positionen können nicht in einen anderen Kassenbeleg verschoben werden';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "pos_receipt_lines_guard" BEFORE INSERT OR UPDATE OR DELETE ON "pos_receipt_lines"
  FOR EACH ROW EXECUTE FUNCTION mueller_pos_child_guard();
CREATE TRIGGER "pos_payments_guard" BEFORE INSERT OR UPDATE OR DELETE ON "pos_payments"
  FOR EACH ROW EXECUTE FUNCTION mueller_pos_child_guard();
