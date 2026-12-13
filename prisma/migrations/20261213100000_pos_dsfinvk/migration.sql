-- AlterEnum
ALTER TYPE "PosReceiptKind" ADD VALUE 'CASH_DIFFERENCE';
ALTER TYPE "PosReceiptKind" ADD VALUE 'OPENING_FLOAT';

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "city" TEXT,
ADD COLUMN     "country" TEXT NOT NULL DEFAULT 'DEU',
ADD COLUMN     "legal_name" TEXT,
ADD COLUMN     "postal_code" TEXT,
ADD COLUMN     "street" TEXT,
ADD COLUMN     "tax_number" TEXT,
ADD COLUMN     "vat_id" TEXT;
