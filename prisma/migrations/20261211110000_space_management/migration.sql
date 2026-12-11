-- CreateEnum
CREATE TYPE "FixtureType" AS ENUM ('SHELF', 'GONDOLA', 'END_CAP', 'TABLE', 'PALLET', 'OUTDOOR');


-- AlterTable
ALTER TABLE "stores" ADD COLUMN     "floor_depth_cm" INTEGER,
ADD COLUMN     "floor_width_cm" INTEGER;

-- CreateTable
CREATE TABLE "space_fixtures" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "FixtureType" NOT NULL DEFAULT 'SHELF',
    "category_id" UUID,
    "location_id" UUID,
    "x" INTEGER NOT NULL,
    "y" INTEGER NOT NULL,
    "width_cm" INTEGER NOT NULL,
    "depth_cm" INTEGER NOT NULL,
    "rotation" INTEGER NOT NULL DEFAULT 0,
    "shelf_count" INTEGER NOT NULL DEFAULT 5,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "space_fixtures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "space_placements" (
    "id" UUID NOT NULL,
    "fixture_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "shelf_no" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "facings" INTEGER NOT NULL,
    "units_per_facing" INTEGER NOT NULL DEFAULT 1,
    "facing_width_cm" INTEGER,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "space_placements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "space_fixtures_organization_id_store_id_idx" ON "space_fixtures"("organization_id", "store_id");

-- CreateIndex
CREATE UNIQUE INDEX "space_fixtures_store_id_code_key" ON "space_fixtures"("store_id", "code");

-- CreateIndex
CREATE INDEX "space_placements_product_id_idx" ON "space_placements"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "space_placements_fixture_id_shelf_no_product_id_key" ON "space_placements"("fixture_id", "shelf_no", "product_id");

-- AddForeignKey
ALTER TABLE "space_fixtures" ADD CONSTRAINT "space_fixtures_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "space_fixtures" ADD CONSTRAINT "space_fixtures_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "space_fixtures" ADD CONSTRAINT "space_fixtures_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "product_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "space_fixtures" ADD CONSTRAINT "space_fixtures_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "warehouse_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "space_placements" ADD CONSTRAINT "space_placements_fixture_id_fkey" FOREIGN KEY ("fixture_id") REFERENCES "space_fixtures"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "space_placements" ADD CONSTRAINT "space_placements_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Fachliche Prüfungen (Flächenmanagement)
ALTER TABLE "stores"
  ADD CONSTRAINT "stores_floor_size" CHECK ((floor_width_cm IS NULL) = (floor_depth_cm IS NULL) AND (floor_width_cm IS NULL OR (floor_width_cm BETWEEN 100 AND 100000 AND floor_depth_cm BETWEEN 100 AND 100000)));
ALTER TABLE "space_fixtures"
  ADD CONSTRAINT "space_fixtures_geometry" CHECK (x >= 0 AND y >= 0 AND width_cm BETWEEN 10 AND 10000 AND depth_cm BETWEEN 10 AND 10000 AND rotation IN (0, 90)),
  ADD CONSTRAINT "space_fixtures_shelves" CHECK (shelf_count BETWEEN 1 AND 12);
ALTER TABLE "space_placements"
  ADD CONSTRAINT "space_placements_values" CHECK (shelf_no >= 1 AND position >= 1 AND facings BETWEEN 1 AND 99 AND units_per_facing BETWEEN 1 AND 9999 AND (facing_width_cm IS NULL OR facing_width_cm BETWEEN 1 AND 1000));

-- Regalboden muss existieren, Artikel gehört zur Organisation des Regals
CREATE OR REPLACE FUNCTION mueller_space_placement_guard() RETURNS trigger AS $$
DECLARE
  f RECORD;
BEGIN
  SELECT shelf_count, organization_id INTO f FROM space_fixtures WHERE id = NEW.fixture_id;
  IF NEW.shelf_no > f.shelf_count THEN
    RAISE EXCEPTION 'Regalboden % existiert nicht (Regal hat % Böden)', NEW.shelf_no, f.shelf_count;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM products WHERE id = NEW.product_id AND organization_id = f.organization_id) THEN
    RAISE EXCEPTION 'Artikel gehört nicht zur Organisation des Regals';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "space_placements_guard" BEFORE INSERT OR UPDATE ON "space_placements"
  FOR EACH ROW EXECUTE FUNCTION mueller_space_placement_guard();

-- Böden mit Platzierungen können nicht entfernt, Regale nicht in einen anderen Markt verschoben werden
CREATE OR REPLACE FUNCTION mueller_space_fixture_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.store_id IS DISTINCT FROM OLD.store_id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    RAISE EXCEPTION 'Ein Regal kann nicht in einen anderen Markt verschoben werden';
  END IF;
  IF NEW.shelf_count < OLD.shelf_count AND EXISTS (SELECT 1 FROM space_placements WHERE fixture_id = NEW.id AND shelf_no > NEW.shelf_count) THEN
    RAISE EXCEPTION 'Auf den entfernten Regalböden stehen noch Artikel';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "space_fixtures_guard" BEFORE UPDATE ON "space_fixtures"
  FOR EACH ROW EXECUTE FUNCTION mueller_space_fixture_guard();
