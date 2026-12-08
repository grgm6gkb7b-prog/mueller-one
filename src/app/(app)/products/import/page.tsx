import type { Metadata } from "next";
import { Forbidden } from "@/components/forbidden";
import { ImportWizard } from "@/components/products/import-wizard";
import { PageHeader } from "@/components/ui/feedback";
import { PRODUCT_IMPORT_FIELDS } from "@/modules/products/import/mapping";
import { listImportBatches } from "@/modules/products/import/service";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Artikelimport" };

export default async function ImportPage() {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "product.import")) return <Forbidden />;
  const history = await listImportBatches(ctx);
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Product Intelligence"
        title="Artikel importieren"
        description="CSV- oder Excel-Datei hochladen, Spalten zuordnen, im Testimport prüfen und erst dann übernehmen. Leere Zellen überschreiben bestehende Werte nicht."
      />
      <ImportWizard fields={PRODUCT_IMPORT_FIELDS.map(({ key, label, required }) => ({ key, label, required: !!required }))} history={history} />
    </div>
  );
}
