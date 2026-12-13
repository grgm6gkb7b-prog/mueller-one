-- Rechnungsprüfung (Phase 4): Lieferantenrechnung gegen Bestellung und Wareneingang

-- CreateEnum
CREATE TYPE "SupplierInvoiceStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'DISPUTED', 'CANCELLED');

-- AlterTable
ALTER TABLE "purchasing_settings" ADD COLUMN     "invoice_price_tolerance_amount" DECIMAL(14,2) NOT NULL DEFAULT 10,
ADD COLUMN     "invoice_price_tolerance_percent" DECIMAL(5,2) NOT NULL DEFAULT 2;

-- CreateTable
CREATE TABLE "supplier_invoices" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "supplier_id" UUID NOT NULL,
    "purchase_order_id" UUID NOT NULL,
    "supplier_invoice_number" TEXT NOT NULL,
    "invoice_date" DATE NOT NULL,
    "due_date" DATE,
    "surcharge_net" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "printed_gross_total" DECIMAL(14,2),
    "status" "SupplierInvoiceStatus" NOT NULL DEFAULT 'DRAFT',
    "net_total" DECIMAL(14,2),
    "tax_total" DECIMAL(14,2),
    "gross_total" DECIMAL(14,2),
    "deviation_amount" DECIMAL(14,2),
    "deviations" JSONB NOT NULL DEFAULT '[]',
    "note" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_id" TEXT NOT NULL,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "submitted_at" TIMESTAMPTZ(3),
    "submitted_by_id" TEXT,
    "submitted_by_name" TEXT,
    "decided_at" TIMESTAMPTZ(3),
    "decided_by_id" TEXT,
    "decided_by_name" TEXT,
    "decision_comment" TEXT,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_name" TEXT,
    "cancel_reason" TEXT,

    CONSTRAINT "supplier_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_invoice_items" (
    "id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "product_id" UUID NOT NULL,
    "purchase_order_item_id" UUID,
    "quantity" DECIMAL(14,3) NOT NULL,
    "unit_price" DECIMAL(14,4) NOT NULL,
    "tax_rate_percent" DECIMAL(5,2) NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "supplier_invoice_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "supplier_invoices_organization_id_status_created_at_idx" ON "supplier_invoices"("organization_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "supplier_invoices_purchase_order_id_idx" ON "supplier_invoices"("purchase_order_id");

-- CreateIndex
CREATE INDEX "supplier_invoices_supplier_id_idx" ON "supplier_invoices"("supplier_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_invoices_organization_id_number_key" ON "supplier_invoices"("organization_id", "number");

-- CreateIndex
CREATE INDEX "supplier_invoice_items_purchase_order_item_id_idx" ON "supplier_invoice_items"("purchase_order_item_id");

-- CreateIndex
CREATE INDEX "supplier_invoice_items_product_id_idx" ON "supplier_invoice_items"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_invoice_items_invoice_id_line_no_key" ON "supplier_invoice_items"("invoice_id", "line_no");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_invoice_items_invoice_id_product_id_key" ON "supplier_invoice_items"("invoice_id", "product_id");

-- AddForeignKey
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoice_items" ADD CONSTRAINT "supplier_invoice_items_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "supplier_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoice_items" ADD CONSTRAINT "supplier_invoice_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invoice_items" ADD CONSTRAINT "supplier_invoice_items_purchase_order_item_id_fkey" FOREIGN KEY ("purchase_order_item_id") REFERENCES "purchase_order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Mengen, Preise und Summen
ALTER TABLE "supplier_invoice_items"
  ADD CONSTRAINT "supplier_invoice_items_quantity_positive" CHECK ("quantity" > 0),
  ADD CONSTRAINT "supplier_invoice_items_price_not_negative" CHECK ("unit_price" >= 0),
  ADD CONSTRAINT "supplier_invoice_items_tax_rate" CHECK ("tax_rate_percent" >= 0 AND "tax_rate_percent" <= 100);
ALTER TABLE "supplier_invoices"
  ADD CONSTRAINT "supplier_invoices_surcharge_not_negative" CHECK ("surcharge_net" >= 0),
  -- Vier-Augen-Prinzip: wer abschließt, entscheidet nicht über die eigenen Abweichungen
  ADD CONSTRAINT "supplier_invoices_four_eyes" CHECK ("decided_by_id" IS NULL OR "submitted_by_id" IS NULL OR "decided_by_id" <> "submitted_by_id"),
  ADD CONSTRAINT "supplier_invoices_submitted_complete" CHECK ("status" IN ('DRAFT', 'CANCELLED') OR ("submitted_at" IS NOT NULL AND "gross_total" IS NOT NULL));
ALTER TABLE "purchasing_settings"
  ADD CONSTRAINT "purchasing_settings_invoice_tolerances" CHECK ("invoice_price_tolerance_percent" >= 0 AND "invoice_price_tolerance_amount" >= 0);

-- Doppelerfassung: Rechnungsnummer je Lieferant nur einmal (stornierte ausgenommen, Groß-/Kleinschreibung egal)
CREATE UNIQUE INDEX "supplier_invoices_supplier_number_unique" ON "supplier_invoices"("organization_id", "supplier_id", lower("supplier_invoice_number")) WHERE "status" <> 'CANCELLED';

-- Rechnungen werden nie gelöscht; Statuswechsel nur entlang des Ablaufs
CREATE TRIGGER "supplier_invoices_no_delete"
  BEFORE DELETE ON "supplier_invoices"
  FOR EACH ROW EXECUTE FUNCTION mueller_prevent_delete();

CREATE OR REPLACE FUNCTION mueller_supplier_invoice_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.number IS DISTINCT FROM OLD.number
     OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id
     OR NEW.purchase_order_id IS DISTINCT FROM OLD.purchase_order_id THEN
    RAISE EXCEPTION 'Nummer, Lieferant und Bestellung einer Rechnung sind unveränderlich';
  END IF;
  IF OLD.status <> 'DRAFT' AND (
       NEW.supplier_invoice_number IS DISTINCT FROM OLD.supplier_invoice_number
       OR NEW.invoice_date IS DISTINCT FROM OLD.invoice_date
       OR NEW.surcharge_net IS DISTINCT FROM OLD.surcharge_net
       OR NEW.printed_gross_total IS DISTINCT FROM OLD.printed_gross_total)
     AND NEW.status <> 'DRAFT' THEN
    RAISE EXCEPTION 'Eine abgeschlossene Rechnung kann nicht geändert werden';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'DRAFT' AND NEW.status IN ('PENDING_APPROVAL', 'APPROVED', 'CANCELLED'))
    OR (OLD.status = 'PENDING_APPROVAL' AND NEW.status IN ('APPROVED', 'DISPUTED', 'DRAFT', 'CANCELLED'))
    OR (OLD.status = 'DISPUTED' AND NEW.status IN ('DRAFT', 'CANCELLED'))
  ) THEN
    RAISE EXCEPTION 'Unzulässiger Statuswechsel der Rechnung: % -> %', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "supplier_invoice_guard"
  BEFORE UPDATE ON "supplier_invoices"
  FOR EACH ROW EXECUTE FUNCTION mueller_supplier_invoice_guard();

-- Positionen nur in Erfassung änderbar
CREATE OR REPLACE FUNCTION mueller_supplier_invoice_item_guard() RETURNS trigger AS $$
DECLARE
  s "SupplierInvoiceStatus";
BEGIN
  SELECT status INTO s FROM supplier_invoices WHERE id = COALESCE(NEW.invoice_id, OLD.invoice_id);
  IF s <> 'DRAFT' THEN
    RAISE EXCEPTION 'Positionen einer abgeschlossenen Rechnung sind unveränderlich';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "supplier_invoice_item_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "supplier_invoice_items"
  FOR EACH ROW EXECUTE FUNCTION mueller_supplier_invoice_item_guard();
