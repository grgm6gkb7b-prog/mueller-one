import type { Metadata } from "next";
import { Forbidden } from "@/components/forbidden";
import { ProductForm } from "@/components/products/product-form";
import { toFormValues } from "@/components/products/product-form-values";
import { PageHeader } from "@/components/ui/feedback";
import { loadLookups } from "@/modules/products/service";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Neuer Artikel" };

export default async function NewProductPage() {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "product.create")) return <Forbidden />;
  const lookups = await loadLookups(ctx.organizationId);
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Product Intelligence" title="Neuer Artikel" description="Pflichtfelder sind mit * markiert. Alle weiteren Angaben verbessern die Datenqualität." />
      <ProductForm lookups={lookups} initial={toFormValues(null, lookups)} canChangeStatus />
    </div>
  );
}
