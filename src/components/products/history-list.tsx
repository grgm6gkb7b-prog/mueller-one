import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/feedback";
import { AUDIT_ACTION_LABELS, PRODUCT_FIELD_LABELS } from "@/modules/products/labels";
import { STATUS_LABELS, ASSORTMENT_LABELS } from "@/modules/products/schema";
import type { HistoryEntry } from "@/modules/products/service";
import { formatDateTime } from "@/lib/utils";

function show(field: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "–";
  if (field === "status") return STATUS_LABELS[v as keyof typeof STATUS_LABELS] ?? String(v);
  if (field === "assortmentType") return ASSORTMENT_LABELS[v as keyof typeof ASSORTMENT_LABELS] ?? String(v);
  if (typeof v === "boolean") return v ? "Ja" : "Nein";
  if (Array.isArray(v)) {
    return v
      .map((x) => {
        const r = x as Record<string, unknown>;
        return `${r.supplier}${r.isPreferred ? " (Haupt)" : ""}${r.listPurchasePrice ? `, EK ${String(r.listPurchasePrice).replace(".", ",")} €` : ""}${r.supplierArticleNumber ? `, Nr. ${r.supplierArticleNumber}` : ""}`;
      })
      .join("; ") || "–";
  }
  if (typeof v === "string" && /^-?\d+\.\d+$/.test(v)) return v.replace(".", ",");
  return String(v);
}

export function HistoryList({ entries }: { entries: HistoryEntry[] }) {
  if (entries.length === 0) return <EmptyState title="Keine Änderungen protokolliert" />;
  return (
    <ol className="space-y-3">
      {entries.map((e) => {
        const changes = Object.entries(e.changes as Record<string, { old: unknown; new: unknown }>).filter(
          ([, c]) => !(e.action.endsWith("CREATE") && (c.new === null || c.new === "" || (Array.isArray(c.new) && c.new.length === 0) || c.new === false)),
        );
        return (
          <li key={e.id}>
            <Card>
              <CardContent className="space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <span className="font-medium">{AUDIT_ACTION_LABELS[e.action] ?? e.action}</span>
                  <span className="text-muted-foreground">
                    {formatDateTime(e.createdAt)} · {e.userName ?? "System"}
                    {e.importBatchId && " · Import"}
                  </span>
                </div>
                <table className="w-full text-sm">
                  <thead className="sr-only">
                    <tr><th>Feld</th><th>Vorher</th><th>Nachher</th></tr>
                  </thead>
                  <tbody className="divide-y">
                    {changes.map(([field, c]) => (
                      <tr key={field} className="align-top">
                        <td className="w-1/4 py-1 pr-3 text-muted-foreground">{PRODUCT_FIELD_LABELS[field] ?? field}</td>
                        {!e.action.endsWith("CREATE") && <td className="w-1/3 py-1 pr-3 text-danger line-through decoration-danger/40">{show(field, c.old)}</td>}
                        <td className="py-1">{show(field, c.new)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          </li>
        );
      })}
    </ol>
  );
}
