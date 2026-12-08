import { readJson, withAuth } from "@/server/api";
import { previewTemplatePdf } from "@/modules/labels/service";

/** POST /api/v1/labels/templates/preview – PDF-Druckvorschau eines (ungespeicherten) Layouts mit Beispielartikeln */
export const POST = withAuth(async (req, ctx) => {
  const pdf = await previewTemplatePdf(ctx, await readJson(req));
  return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": 'inline; filename="vorschau.pdf"' } });
});
