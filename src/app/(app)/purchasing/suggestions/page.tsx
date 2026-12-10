import type { Metadata } from "next";
import { Forbidden } from "@/components/forbidden";
import { PurchasingTabs } from "@/components/purchasing/nav";
import { SuggestionTable } from "@/components/purchasing/suggestion-table";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { formatDateTime } from "@/lib/utils";
import { loadInventorySettings, loadLocationOptions } from "@/modules/inventory/settings";
import { buildSuggestions } from "@/modules/purchasing/suggestions";
import { hasPermission } from "@/server/authz/guard";
import { pageContext } from "@/server/page-context";

export const metadata: Metadata = { title: "Bestellvorschlag" };

export default async function SuggestionsPage() {
  const ctx = await pageContext();
  if (!hasPermission(ctx, "purchase.read")) return <Forbidden />;
  const canOrder = hasPermission(ctx, "purchase.order");
  const [result, locations, invSettings] = await Promise.all([buildSuggestions(ctx), loadLocationOptions(ctx.organizationId), loadInventorySettings(ctx.organizationId)]);
  const { counts } = result;
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Disposition"
        title="Bestellvorschlag"
        description={`Bestellpunktverfahren: Ein Artikel wird vorgeschlagen, wenn frei verfügbarer Bestand plus Zulauf den Meldebestand erreicht. Absatz aus den letzten ${result.windowDays} Tagen, berechnet ${formatDateTime(result.generatedAt)}. Nichts wird automatisch bestellt.`}
      />
      <PurchasingTabs current="/purchasing/suggestions" />
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {([["Vorgeschlagene Artikel", counts.lines], ["Dringend", counts.urgent], ["Bereits in Entwurf/Freigabe", counts.planned], ["Ohne Lieferant", counts.withoutSupplier]] as const).map(([label, n]) => (
          <div key={label} className="rounded-lg border bg-card p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-2xl font-semibold tabular-nums">{n}</dd>
          </div>
        ))}
      </dl>
      {result.groups.length === 0 ? (
        <EmptyState title="Kein Bestellbedarf" description="Alle Artikel mit gepflegtem Mindest- oder Sicherheitsbestand sind ausreichend versorgt (inklusive Zulauf)." />
      ) : (
        <SuggestionTable groups={result.groups} locations={locations.map((l) => ({ id: l.id, label: l.label }))} defaultLocationId={invSettings.defaultReceivingLocationId} canOrder={canOrder} />
      )}
    </div>
  );
}
