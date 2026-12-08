-- CreateEnum
CREATE TYPE "PriceListScope" AS ENUM ('CENTRAL', 'STORE');

-- CreateEnum
CREATE TYPE "PriceRoundingRule" AS ENUM ('CENT', 'NINE', 'NINETY_NINE');

-- CreateEnum
CREATE TYPE "BasePriceUnit" AS ENUM ('KG', 'L', 'M', 'M2', 'M3');

-- CreateEnum
CREATE TYPE "PriceType" AS ENUM ('REGULAR', 'PROMOTION');

-- CreateEnum
CREATE TYPE "PriceStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LabelJobSource" AS ENUM ('MANUAL', 'PRICE_CHANGE');

-- CreateEnum
CREATE TYPE "LabelJobStatus" AS ENUM ('OPEN', 'PRINTED', 'CONFIRMED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "IntegrationJobStatus" AS ENUM ('PENDING', 'EXPORTED', 'FAILED');

-- AlterTable
ALTER TABLE "supplier_products" ADD COLUMN     "backend_discount_percent" DECIMAL(5,2),
ADD COLUMN     "discount_percent" DECIMAL(5,2),
ADD COLUMN     "freight_cost_amount" DECIMAL(14,4),
ADD COLUMN     "freight_cost_percent" DECIMAL(5,2);

-- CreateTable
CREATE TABLE "price_lists" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "scope" "PriceListScope" NOT NULL,
    "store_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "price_lists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pricing_settings" (
    "organization_id" UUID NOT NULL,
    "approval_threshold_percent" DECIMAL(5,2) NOT NULL DEFAULT 10,
    "approval_always" BOOLEAN NOT NULL DEFAULT false,
    "default_target_margin_percent" DECIMAL(5,2) NOT NULL DEFAULT 35,
    "default_min_margin_percent" DECIMAL(5,2) NOT NULL DEFAULT 10,
    "rounding_rule" "PriceRoundingRule" NOT NULL DEFAULT 'NINE',
    "auto_label_jobs" BOOLEAN NOT NULL DEFAULT true,
    "default_label_template_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by_id" TEXT,

    CONSTRAINT "pricing_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "product_pricing" (
    "product_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "target_margin_percent" DECIMAL(5,2),
    "min_margin_percent" DECIMAL(5,2),
    "min_price_gross" DECIMAL(14,4),
    "content_quantity" DECIMAL(14,4),
    "content_unit" "BasePriceUnit",
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by_id" TEXT,

    CONSTRAINT "product_pricing_pkey" PRIMARY KEY ("product_id")
);

-- CreateTable
CREATE TABLE "price_history" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "price_list_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "type" "PriceType" NOT NULL,
    "status" "PriceStatus" NOT NULL,
    "gross_price" DECIMAL(14,4) NOT NULL,
    "net_price" DECIMAL(14,4) NOT NULL,
    "tax_rate_percent" DECIMAL(5,2) NOT NULL,
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_to" TIMESTAMPTZ(3),
    "effective_from" TIMESTAMPTZ(3),
    "reason" TEXT,
    "landed_cost" DECIMAL(14,4),
    "margin_percent" DECIMAL(9,4),
    "markup_percent" DECIMAL(9,4),
    "previous_gross_price" DECIMAL(14,4),
    "warnings" JSONB NOT NULL DEFAULT '[]',
    "created_by_id" TEXT NOT NULL,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activated_at" TIMESTAMPTZ(3),
    "end_processed_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_id" TEXT,

    CONSTRAINT "price_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_requests" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "reasons" JSONB NOT NULL DEFAULT '[]',
    "summary" TEXT NOT NULL,
    "requested_by_id" TEXT NOT NULL,
    "requested_by_name" TEXT NOT NULL,
    "requested_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by_id" TEXT,
    "decided_by_name" TEXT,
    "decided_at" TIMESTAMPTZ(3),
    "comment" TEXT,

    CONSTRAINT "approval_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "label_templates" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "current_version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "label_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "label_template_versions" (
    "id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "layout" JSONB NOT NULL,
    "logo" BYTEA,
    "logo_mime_type" TEXT,
    "change_note" TEXT,
    "created_by_id" TEXT NOT NULL,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "label_template_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "label_print_jobs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "source" "LabelJobSource" NOT NULL,
    "status" "LabelJobStatus" NOT NULL DEFAULT 'OPEN',
    "template_version_id" UUID NOT NULL,
    "price_list_id" UUID NOT NULL,
    "due_date" DATE,
    "created_by_id" TEXT NOT NULL,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "print_count" INTEGER NOT NULL DEFAULT 0,
    "printed_at" TIMESTAMPTZ(3),
    "printed_by_name" TEXT,
    "confirmed_at" TIMESTAMPTZ(3),
    "confirmed_by_name" TEXT,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_name" TEXT,

    CONSTRAINT "label_print_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "label_print_job_items" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "price_id" UUID,
    "purpose" TEXT NOT NULL DEFAULT 'CURRENT',
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "data" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "label_print_job_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_jobs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "status" "IntegrationJobStatus" NOT NULL DEFAULT 'PENDING',
    "idempotency_key" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "export_batch_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(3),

    CONSTRAINT "integration_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "price_lists_organization_id_code_key" ON "price_lists"("organization_id", "code");

-- CreateIndex
CREATE INDEX "product_pricing_organization_id_idx" ON "product_pricing"("organization_id");

-- CreateIndex
CREATE INDEX "price_history_organization_id_product_id_price_list_id_stat_idx" ON "price_history"("organization_id", "product_id", "price_list_id", "status", "effective_from");

-- CreateIndex
CREATE INDEX "price_history_organization_id_status_activated_at_valid_fro_idx" ON "price_history"("organization_id", "status", "activated_at", "valid_from");

-- CreateIndex
CREATE INDEX "price_history_organization_id_created_at_idx" ON "price_history"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "approval_requests_organization_id_status_requested_at_idx" ON "approval_requests"("organization_id", "status", "requested_at");

-- CreateIndex
CREATE UNIQUE INDEX "approval_requests_entity_type_entity_id_key" ON "approval_requests"("entity_type", "entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "label_templates_organization_id_name_key" ON "label_templates"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "label_template_versions_template_id_version_key" ON "label_template_versions"("template_id", "version");

-- CreateIndex
CREATE INDEX "label_print_jobs_organization_id_status_created_at_idx" ON "label_print_jobs"("organization_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "label_print_job_items_job_id_idx" ON "label_print_job_items"("job_id");

-- CreateIndex
CREATE INDEX "label_print_job_items_price_id_idx" ON "label_print_job_items"("price_id");

-- CreateIndex
CREATE INDEX "integration_jobs_organization_id_type_status_created_at_idx" ON "integration_jobs"("organization_id", "type", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "integration_jobs_organization_id_idempotency_key_key" ON "integration_jobs"("organization_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_settings" ADD CONSTRAINT "pricing_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_pricing" ADD CONSTRAINT "product_pricing_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_pricing" ADD CONSTRAINT "product_pricing_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_history" ADD CONSTRAINT "price_history_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_history" ADD CONSTRAINT "price_history_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_lists"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_history" ADD CONSTRAINT "price_history_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "label_templates" ADD CONSTRAINT "label_templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "label_template_versions" ADD CONSTRAINT "label_template_versions_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "label_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "label_print_jobs" ADD CONSTRAINT "label_print_jobs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "label_print_jobs" ADD CONSTRAINT "label_print_jobs_template_version_id_fkey" FOREIGN KEY ("template_version_id") REFERENCES "label_template_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "label_print_jobs" ADD CONSTRAINT "label_print_jobs_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_lists"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "label_print_job_items" ADD CONSTRAINT "label_print_job_items_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "label_print_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "label_print_job_items" ADD CONSTRAINT "label_print_job_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "label_print_job_items" ADD CONSTRAINT "label_print_job_items_price_id_fkey" FOREIGN KEY ("price_id") REFERENCES "price_history"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integration_jobs" ADD CONSTRAINT "integration_jobs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ═════════════════════════════════════════════════════════════
-- Fachliche Regeln, die Prisma nicht ausdrücken kann (handgepflegt)
-- ═════════════════════════════════════════════════════════════

-- Preislisten: genau eine zentrale Liste je Organisation, höchstens eine lokale Liste je Markt
CREATE UNIQUE INDEX "price_lists_one_central_per_org" ON "price_lists" ("organization_id") WHERE "scope" = 'CENTRAL';
CREATE UNIQUE INDEX "price_lists_one_per_store" ON "price_lists" ("store_id") WHERE "scope" = 'STORE';
ALTER TABLE "price_lists"
  ADD CONSTRAINT "price_lists_scope_store" CHECK (
    ("scope" = 'CENTRAL' AND "store_id" IS NULL) OR ("scope" = 'STORE' AND "store_id" IS NOT NULL)
  );

-- Einkaufskonditionen
ALTER TABLE "supplier_products"
  ADD CONSTRAINT "supplier_products_discount_range" CHECK ("discount_percent" IS NULL OR ("discount_percent" >= 0 AND "discount_percent" < 100)),
  ADD CONSTRAINT "supplier_products_backend_discount_range" CHECK ("backend_discount_percent" IS NULL OR ("backend_discount_percent" >= 0 AND "backend_discount_percent" < 100)),
  ADD CONSTRAINT "supplier_products_freight_non_negative" CHECK (
    ("freight_cost_amount" IS NULL OR "freight_cost_amount" >= 0) AND ("freight_cost_percent" IS NULL OR ("freight_cost_percent" >= 0 AND "freight_cost_percent" < 100))
  );

-- Einstellungen und Kalkulationsparameter
ALTER TABLE "pricing_settings"
  ADD CONSTRAINT "pricing_settings_ranges" CHECK (
    "approval_threshold_percent" >= 0 AND "approval_threshold_percent" <= 100
    AND "default_target_margin_percent" >= 0 AND "default_target_margin_percent" < 100
    AND "default_min_margin_percent" >= 0 AND "default_min_margin_percent" < 100
  );
ALTER TABLE "product_pricing"
  ADD CONSTRAINT "product_pricing_ranges" CHECK (
    ("target_margin_percent" IS NULL OR ("target_margin_percent" >= 0 AND "target_margin_percent" < 100))
    AND ("min_margin_percent" IS NULL OR ("min_margin_percent" >= 0 AND "min_margin_percent" < 100))
    AND ("min_price_gross" IS NULL OR "min_price_gross" >= 0)
    AND ("content_quantity" IS NULL OR "content_quantity" > 0)
    AND (("content_quantity" IS NULL) = ("content_unit" IS NULL))
  );

-- Preise
ALTER TABLE "price_history"
  ADD CONSTRAINT "price_history_amounts_positive" CHECK ("gross_price" > 0 AND "net_price" > 0 AND "net_price" <= "gross_price"),
  ADD CONSTRAINT "price_history_tax_range" CHECK ("tax_rate_percent" >= 0 AND "tax_rate_percent" < 100),
  ADD CONSTRAINT "price_history_valid_range" CHECK ("valid_to" IS NULL OR "valid_to" > "valid_from"),
  ADD CONSTRAINT "price_history_promotion_needs_end" CHECK ("type" <> 'PROMOTION' OR "valid_to" IS NOT NULL),
  ADD CONSTRAINT "price_history_effective_when_approved" CHECK (("status" = 'APPROVED') = ("effective_from" IS NOT NULL) OR "status" = 'CANCELLED'),
  ADD CONSTRAINT "price_history_effective_not_before_valid" CHECK ("effective_from" IS NULL OR "effective_from" >= "valid_from");

-- Preishistorie ist revisionssicher: kein Löschen, Inhalte unveränderlich, nur definierte Statuswechsel
CREATE OR REPLACE FUNCTION mueller_price_history_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Preishistorie darf nicht gelöscht werden';
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.price_list_id IS DISTINCT FROM OLD.price_list_id
     OR NEW.product_id IS DISTINCT FROM OLD.product_id
     OR NEW.type IS DISTINCT FROM OLD.type
     OR NEW.gross_price IS DISTINCT FROM OLD.gross_price
     OR NEW.net_price IS DISTINCT FROM OLD.net_price
     OR NEW.tax_rate_percent IS DISTINCT FROM OLD.tax_rate_percent
     OR NEW.valid_from IS DISTINCT FROM OLD.valid_from
     OR NEW.valid_to IS DISTINCT FROM OLD.valid_to
     OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.landed_cost IS DISTINCT FROM OLD.landed_cost
     OR NEW.margin_percent IS DISTINCT FROM OLD.margin_percent
     OR NEW.markup_percent IS DISTINCT FROM OLD.markup_percent
     OR NEW.previous_gross_price IS DISTINCT FROM OLD.previous_gross_price
     OR NEW.warnings IS DISTINCT FROM OLD.warnings
     OR NEW.created_by_id IS DISTINCT FROM OLD.created_by_id
     OR NEW.created_by_name IS DISTINCT FROM OLD.created_by_name
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Preisdaten sind unveränderlich. Bitte einen neuen Preis anlegen.';
  END IF;
  IF OLD.effective_from IS NOT NULL AND NEW.effective_from IS DISTINCT FROM OLD.effective_from THEN
    RAISE EXCEPTION 'Der Wirksamkeitsbeginn eines Preises kann nicht geändert werden';
  END IF;
  IF OLD.activated_at IS NOT NULL AND NEW.activated_at IS DISTINCT FROM OLD.activated_at THEN
    RAISE EXCEPTION 'activated_at kann nur einmal gesetzt werden';
  END IF;
  IF OLD.end_processed_at IS NOT NULL AND NEW.end_processed_at IS DISTINCT FROM OLD.end_processed_at THEN
    RAISE EXCEPTION 'end_processed_at kann nur einmal gesetzt werden';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'PENDING_APPROVAL' AND NEW.status IN ('APPROVED', 'REJECTED', 'CANCELLED'))
      OR (OLD.status = 'APPROVED' AND NEW.status = 'CANCELLED' AND OLD.activated_at IS NULL)
    ) THEN
      RAISE EXCEPTION 'Unzulässiger Statuswechsel des Preises: % -> %', OLD.status, NEW.status;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "price_history_guard"
  BEFORE UPDATE OR DELETE ON "price_history"
  FOR EACH ROW EXECUTE FUNCTION mueller_price_history_guard();

-- Freigaben: Vier-Augen-Prinzip und keine Löschung
ALTER TABLE "approval_requests"
  ADD CONSTRAINT "approval_requests_four_eyes" CHECK ("decided_by_id" IS NULL OR "decided_by_id" <> "requested_by_id"),
  ADD CONSTRAINT "approval_requests_decision_complete" CHECK (
    ("status" IN ('APPROVED', 'REJECTED')) = ("decided_by_id" IS NOT NULL AND "decided_at" IS NOT NULL)
  );
CREATE TRIGGER "approval_requests_no_delete"
  BEFORE DELETE ON "approval_requests"
  FOR EACH ROW EXECUTE FUNCTION mueller_prevent_delete();

-- Vorlagenversionen sind unveränderlich
CREATE TRIGGER "label_template_versions_immutable"
  BEFORE UPDATE OR DELETE ON "label_template_versions"
  FOR EACH ROW EXECUTE FUNCTION mueller_prevent_modification();
ALTER TABLE "label_template_versions"
  ADD CONSTRAINT "label_template_versions_logo_size" CHECK ("logo" IS NULL OR octet_length("logo") <= 204800);

-- Druckaufträge
ALTER TABLE "label_print_job_items"
  ADD CONSTRAINT "label_print_job_items_quantity_range" CHECK ("quantity" BETWEEN 1 AND 500),
  ADD CONSTRAINT "label_print_job_items_purpose" CHECK ("purpose" IN ('CURRENT', 'START', 'END'));
CREATE UNIQUE INDEX "label_print_job_items_unique_price" ON "label_print_job_items" ("job_id", "price_id", "purpose") WHERE "price_id" IS NOT NULL;
-- Höchstens ein offener automatischer Auftrag je Preisliste und Stichtag (Sammeldruck)
CREATE UNIQUE INDEX "label_print_jobs_one_open_auto" ON "label_print_jobs" ("organization_id", "price_list_id", "due_date")
  WHERE "source" = 'PRICE_CHANGE' AND "status" = 'OPEN';
CREATE TRIGGER "label_print_jobs_no_delete"
  BEFORE DELETE ON "label_print_jobs"
  FOR EACH ROW EXECUTE FUNCTION mueller_prevent_delete();
