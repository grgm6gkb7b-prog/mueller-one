import { withAuth } from "@/server/api";
import { returnPdf } from "@/modules/returns/pdf";

/** GET /api/v1/supplier-returns/{id}/pdf – Rücksendeschein */
export const GET = withAuth<{ id: string }>(async (_req, ctx, { id }) => {
  const { pdf, fileName } = await returnPdf(ctx, "supplier", id);
  return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${fileName}"`, "Cache-Control": "no-store" } });
});
