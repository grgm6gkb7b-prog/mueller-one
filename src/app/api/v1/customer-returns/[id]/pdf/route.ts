import { withAuth } from "@/server/api";
import { returnPdf } from "@/modules/returns/pdf";

/** GET /api/v1/customer-returns/{id}/pdf – Retourenbeleg */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => {
  const { pdf, fileName } = await returnPdf(ctx, "customer", id);
  return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${fileName}"`, "Cache-Control": "no-store" } });
});
