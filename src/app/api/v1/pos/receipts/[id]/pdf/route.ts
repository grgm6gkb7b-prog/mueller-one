import { withAuth } from "@/server/api";
import { receiptPdf } from "@/modules/pos/pdf";

/** GET /api/v1/pos/receipts/{id}/pdf – Kassenbon (80 mm) */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => {
  const { pdf, fileName } = await receiptPdf(ctx, id);
  return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${fileName}"`, "Cache-Control": "no-store" } });
});
