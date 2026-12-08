import { withAuth } from "@/server/api";
import { exportProductsCsv, exportProductsXlsx } from "@/modules/products/export";

/** GET /api/v1/products/export?format=csv|xlsx&… – Export der gefilterten Artikelliste */
export const GET = withAuth(async (req, ctx) => {
  const params = Object.fromEntries(new URL(req.url).searchParams);
  const { format = "csv", ...query } = params;
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === "xlsx") {
    const body = await exportProductsXlsx(ctx, query);
    return new Response(body as BodyInit, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="artikel-${stamp}.xlsx"`,
      },
    });
  }
  const csv = await exportProductsCsv(ctx, query);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="artikel-${stamp}.csv"`,
    },
  });
});
