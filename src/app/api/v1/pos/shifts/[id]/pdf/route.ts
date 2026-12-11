import { withAuth } from "@/server/api";
import { shiftPdf } from "@/modules/pos/pdf";

/** GET /api/v1/pos/shifts/{id}/pdf – X-Bon (offene Schicht) bzw. Z-Bon */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => {
  const { pdf, fileName } = await shiftPdf(ctx, id);
  return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${fileName}"`, "Cache-Control": "no-store" } });
});
