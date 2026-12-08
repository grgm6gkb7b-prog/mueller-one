import { NextResponse } from "next/server";
import { withAuth } from "@/server/api";
import { ValidationError } from "@/server/errors";
import { createImportBatch, listImportBatches } from "@/modules/products/import/service";

/** GET /api/v1/imports – Importhistorie */
export const GET = withAuth(async (_req, ctx) => {
  return NextResponse.json({ items: await listImportBatches(ctx) });
});

/** POST /api/v1/imports – Datei hochladen (multipart/form-data, Feld "file") */
export const POST = withAuth(async (req, ctx) => {
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!file || typeof file === "string") throw new ValidationError("Bitte eine CSV- oder Excel-Datei auswählen.");
  const buffer = new Uint8Array(await file.arrayBuffer());
  return NextResponse.json(await createImportBatch(ctx, file.name, buffer), { status: 201 });
});
