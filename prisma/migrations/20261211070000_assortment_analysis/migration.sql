
-- CreateTable
CREATE TABLE "assortment_settings" (
    "organization_id" UUID NOT NULL,
    "period_count" INTEGER NOT NULL DEFAULT 12,
    "a_share_percent" DECIMAL(5,2) NOT NULL DEFAULT 80,
    "b_share_percent" DECIMAL(5,2) NOT NULL DEFAULT 95,
    "x_max_cv" DECIMAL(6,3) NOT NULL DEFAULT 0.5,
    "y_max_cv" DECIMAL(6,3) NOT NULL DEFAULT 1.0,
    "slow_mover_days" INTEGER NOT NULL DEFAULT 90,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by_id" TEXT,

    CONSTRAINT "assortment_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "assortment_runs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "period_from" TIMESTAMPTZ(3) NOT NULL,
    "period_to" TIMESTAMPTZ(3) NOT NULL,
    "params" JSONB NOT NULL,
    "summary" JSONB NOT NULL,
    "analyzed_count" INTEGER NOT NULL,
    "changed_count" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" TEXT NOT NULL,
    "created_by_name" TEXT NOT NULL,

    CONSTRAINT "assortment_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assortment_runs_organization_id_created_at_idx" ON "assortment_runs"("organization_id", "created_at");

-- AddForeignKey
ALTER TABLE "assortment_settings" ADD CONSTRAINT "assortment_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assortment_runs" ADD CONSTRAINT "assortment_runs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ─── Fachliche Regeln (Sortimentsanalyse) ────────────────────
ALTER TABLE "assortment_settings"
  ADD CONSTRAINT "assortment_settings_period_range" CHECK (period_count BETWEEN 3 AND 36),
  ADD CONSTRAINT "assortment_settings_share_order" CHECK (a_share_percent > 0 AND a_share_percent < b_share_percent AND b_share_percent < 100),
  ADD CONSTRAINT "assortment_settings_cv_order" CHECK (x_max_cv > 0 AND x_max_cv < y_max_cv AND y_max_cv <= 10),
  ADD CONSTRAINT "assortment_settings_slow_mover_range" CHECK (slow_mover_days BETWEEN 7 AND 730);

ALTER TABLE "assortment_runs"
  ADD CONSTRAINT "assortment_runs_counts" CHECK (analyzed_count >= 0 AND changed_count >= 0 AND changed_count <= analyzed_count),
  ADD CONSTRAINT "assortment_runs_period" CHECK (period_from < period_to);

-- Übernahmeprotokolle sind unveränderlich
CREATE TRIGGER assortment_runs_immutable BEFORE UPDATE OR DELETE ON "assortment_runs"
  FOR EACH ROW EXECUTE FUNCTION mueller_prevent_modification();
