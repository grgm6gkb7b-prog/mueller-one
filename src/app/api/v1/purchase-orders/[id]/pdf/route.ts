import { withAuth } from "@/server/api";
import { orderPdf } from "@/modules/purchasing/pdf";

/** GET /api/v1/purchase-orders/{id}/pdf – Bestellschein als PDF */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => {
  const { pdf, fileName } = await orderPdf(ctx, id);
  return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${fileName}"`, "Cache-Control": "no-store" } });
});
