import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { exportPosPrices, listPosQueue } from "@/modules/pricing/pos";

/** GET /api/v1/pricing/pos-export – offene Preisänderungen für die Kasse und letzte Exporte */
export const GET = withAuth(async (_req, ctx) => NextResponse.json(await listPosQueue(ctx)));

/** POST /api/v1/pricing/pos-export – offene Preisänderungen als CSV exportieren (genau einmal) */
export const POST = withAuth(async (_req, ctx) => {
  const { batchId, count, csv } = await exportPosPrices(ctx);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="kassenpreise-${new Date().toISOString().slice(0, 10)}-${batchId.slice(0, 8)}.csv"`,
      "X-Export-Batch": batchId,
      "X-Export-Count": String(count),
    },
  });
});
