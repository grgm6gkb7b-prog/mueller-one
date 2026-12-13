import { withAuth } from "@/server/api";
import { exportDsfinvk } from "@/modules/pos/dsfinvk/service";

const query = (req: Request) => Object.fromEntries(new URL(req.url).searchParams);

/** GET /api/v1/pos/exports/dsfinvk?from=JJJJ-MM-TT&to=JJJJ-MM-TT[&registerId=] – ZIP nach DSFinV-K 2.4 */
export const GET = withAuth(async (req, ctx) => {
  const { zip, fileName, shifts, receipts, simulationReceipts } = await exportDsfinvk(ctx, query(req));
  return new Response(new Uint8Array(zip), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
      "X-Export-Shifts": String(shifts),
      "X-Export-Receipts": String(receipts),
      "X-Export-Simulation-Receipts": String(simulationReceipts),
    },
  });
});
