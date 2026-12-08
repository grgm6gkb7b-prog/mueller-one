import { NextResponse } from "next/server";
import { readJson, withAuth } from "@/server/api";
import { createProduct, listProducts } from "@/modules/products/service";

/** GET /api/v1/products – Artikelsuche mit Filtern, Sortierung und serverseitiger Paginierung */
export const GET = withAuth(async (req, ctx) => {
  const params = Object.fromEntries(new URL(req.url).searchParams);
  return NextResponse.json(await listProducts(ctx, params));
});

/** POST /api/v1/products – Artikel anlegen */
export const POST = withAuth(async (req, ctx) => {
  const product = await createProduct(ctx, await readJson(req));
  return NextResponse.json(product, { status: 201, headers: { Location: `/api/v1/products/${product.id}` } });
});
