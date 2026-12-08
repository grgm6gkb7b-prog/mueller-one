import { withAuth } from "@/server/api";
import { printJob } from "@/modules/labels/service";

/** POST /api/v1/labels/jobs/{id}/pdf – PDF erzeugen und Druck vermerken (POST, da der Status wechselt) */
export const POST = withAuth<{ id: string }>(async (_req, ctx, { id }) => {
  const { pdf, fileName } = await printJob(ctx, id);
  return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${fileName}"` } });
});
