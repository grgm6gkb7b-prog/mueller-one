import { withAuth } from "@/server/api";
import { analysisCsv, buildAssortmentAnalysis } from "@/modules/assortment/service";

/** GET /api/v1/assortment/export?… – Analyse als CSV (gleiche Filter wie die Liste) */
export const GET = withAuth(async (req, ctx) => {
  const { filtered } = await buildAssortmentAnalysis(ctx, Object.fromEntries(new URL(req.url).searchParams));
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(analysisCsv(filtered), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="sortimentsanalyse-${stamp}.csv"` },
  });
});
