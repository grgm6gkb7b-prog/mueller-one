import { withAuth } from "@/server/api";
import { downloadPosBatch } from "@/modules/pricing/pos";

/** GET /api/v1/pricing/pos-export/{batchId} – frühere Kassenpreisdatei erneut herunterladen */
export const GET = withAuth<{ batchId: string }>(async (_req, ctx, { batchId }) => {
  const csv = await downloadPosBatch(ctx, batchId);
  return new Response(csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="kassenpreise-${batchId.slice(0, 8)}.csv"` },
  });
});
