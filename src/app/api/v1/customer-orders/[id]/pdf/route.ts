import { withAuth } from "@/server/api";
import { salesOrderPdf } from "@/modules/sales/pdf";

/** GET /api/v1/customer-orders/{id}/pdf?type=quote|confirmation|pickup – Angebot, Auftragsbestätigung oder Abholschein */
export const GET = withAuth<{ id: string }>(async (req, ctx, { id }) => {
  const { pdf, fileName } = await salesOrderPdf(ctx, id, new URL(req.url).searchParams.get("type"));
  return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${fileName}"`, "Cache-Control": "no-store" } });
});
