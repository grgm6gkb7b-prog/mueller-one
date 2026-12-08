import type { Metadata } from "next";
import { Forbidden } from "@/components/forbidden";
import { InventoryTabs } from "@/components/inventory/nav";
import { PostingForm } from "@/components/inventory/posting-form";
import { Card, CardContent } from "@/components/ui/card";
import { Alert, PageHeader } from "@/components/ui/feedback";
import { MANUAL_POSTING_TYPES, type ManualPostingType } from "@/modules/inventory/labels";
import { loadLocationOptions } from "@/modules/inventory/settings";
import { hasPermission } from "@/server/authz/guard";
import { db } from "@/server/db";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Bestandsbuchung" };

export default async function PostPage({ searchParams }: { searchParams: Promise<{ product?: string; type?: string }> }) {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "inventory.post")) return <Forbidden />;
  const sp = await searchParams;
  const locations = await loadLocationOptions(ctx.organizationId);
  const product = sp.product && /^[0-9a-f-]{36}$/i.test(sp.product) ? await db.product.findFirst({ where: { id: sp.product, organizationId: ctx.organizationId }, select: { id: true, articleNumber: true, name: true } }) : null;
  const type = MANUAL_POSTING_TYPES.includes(sp.type as ManualPostingType) ? (sp.type as ManualPostingType) : undefined;
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Inventory Management" title="Bestandsbuchung erfassen" description="Umlagerung, Abschrift, Bruch, Retouren und weitere Bewegungen. Wareneingänge bitte über Goods Receiving, Inventurdifferenzen über Inventory Audit buchen." />
      <InventoryTabs current="/inventory/post" />
      {locations.length === 0 ? (
        <Alert variant="warning" title="Keine Lagerplätze">Bitte zuerst unter „Lagerstruktur und Regeln“ einen Lagerplatz anlegen.</Alert>
      ) : (
        <Card className="max-w-3xl">
          <CardContent>
            <PostingForm locations={locations.map((l) => ({ id: l.id, label: l.label }))} initialProduct={product} initialType={type} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
