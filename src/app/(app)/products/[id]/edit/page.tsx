import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { ProductForm } from "@/components/products/product-form";
import { toFormValues } from "@/components/products/product-form-values";
import { PageHeader } from "@/components/ui/feedback";
import { getProduct, loadLookups } from "@/modules/products/service";
import { hasPermission } from "@/server/authz/guard";
import { NotFoundError } from "@/server/errors";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Artikel bearbeiten" };

export default async function EditProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await pageContext();
  if (!hasPermission(ctx, "product.update")) return <Forbidden />;
  const product = await getProduct(ctx, id).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const lookups = await loadLookups(ctx.organizationId);
  return (
    <div className="space-y-5">
      <PageHeader eyebrow={`Artikel ${product.fields.articleNumber}`} title="Artikel bearbeiten" description={product.fields.name} />
      <ProductForm
        lookups={lookups}
        initial={toFormValues(product.fields as never, lookups)}
        productId={product.id}
        version={product.version}
        canChangeStatus={hasPermission(ctx, "product.status")}
      />
    </div>
  );
}
