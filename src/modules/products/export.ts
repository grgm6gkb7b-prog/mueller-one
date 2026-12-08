import ExcelJS from "exceljs";
import Papa from "papaparse";
import { db } from "@/server/db";
import { requirePermission } from "@/server/authz/guard";
import { ValidationError } from "@/server/errors";
import { ASSORTMENT_LABELS, STATUS_LABELS } from "./schema";
import { buildProductWhere, normDec, parseListQuery, type ServiceContext } from "./service";

export const EXPORT_MAX_ROWS = 50_000;

const COLUMNS = [
  { key: "articleNumber", header: "Artikelnummer" },
  { key: "name", header: "Artikelbezeichnung" },
  { key: "gtin", header: "GTIN/EAN" },
  { key: "brand", header: "Marke" },
  { key: "manufacturer", header: "Hersteller" },
  { key: "manufacturerArticleNumber", header: "Herstellerartikelnummer" },
  { key: "categoryCode", header: "Warengruppe" },
  { key: "categoryName", header: "Warengruppenbezeichnung" },
  { key: "taxCodeKey", header: "Steuerschlüssel" },
  { key: "baseUnitCode", header: "Basiseinheit" },
  { key: "status", header: "Status" },
  { key: "assortmentType", header: "Sortimentsart" },
  { key: "minStock", header: "Mindestbestand" },
  { key: "targetStock", header: "Zielbestand" },
  { key: "qualityScore", header: "Datenqualität" },
  { key: "updatedAt", header: "Geändert am" },
] as const;

type Row = Record<(typeof COLUMNS)[number]["key"], string | number>;

async function loadRows(ctx: ServiceContext, rawQuery: unknown): Promise<Row[]> {
  requirePermission(ctx, "product.export");
  const query = parseListQuery({ ...(rawQuery as object), page: 1, pageSize: 100 });
  const { where } = await buildProductWhere(ctx, query);
  const total = await db.product.count({ where });
  if (total > EXPORT_MAX_ROWS) {
    throw new ValidationError(`Der Export ist auf ${EXPORT_MAX_ROWS.toLocaleString("de-DE")} Artikel begrenzt. Bitte Filter setzen.`);
  }
  const products = await db.product.findMany({
    where,
    orderBy: [{ [query.sort]: query.dir }, { id: "asc" }],
    include: { category: true, taxCode: true, baseUnit: true, barcodes: { where: { isPrimary: true } } },
  });
  return products.map((p) => ({
    articleNumber: p.articleNumber,
    name: p.name,
    gtin: p.barcodes[0]?.code ?? "",
    brand: p.brand ?? "",
    manufacturer: p.manufacturer ?? "",
    manufacturerArticleNumber: p.manufacturerArticleNumber ?? "",
    categoryCode: p.category?.code ?? "",
    categoryName: p.category?.name ?? "",
    taxCodeKey: p.taxCode?.key ?? "",
    baseUnitCode: p.baseUnit.code,
    status: STATUS_LABELS[p.status],
    assortmentType: ASSORTMENT_LABELS[p.assortmentType],
    minStock: normDec(p.minStock?.toString())?.replace(".", ",") ?? "",
    targetStock: normDec(p.targetStock?.toString())?.replace(".", ",") ?? "",
    qualityScore: p.qualityScore,
    updatedAt: p.updatedAt.toISOString(),
  }));
}

/** CSV mit Semikolon und UTF-8-BOM, damit Excel in Deutschland Umlaute und Spalten korrekt erkennt. */
export async function exportProductsCsv(ctx: ServiceContext, rawQuery: unknown): Promise<string> {
  const rows = await loadRows(ctx, rawQuery);
  const csv = Papa.unparse(
    { fields: COLUMNS.map((c) => c.header), data: rows.map((r) => COLUMNS.map((c) => r[c.key])) },
    { delimiter: ";", escapeFormulae: true },
  );
  return "﻿" + csv;
}

export async function exportProductsXlsx(ctx: ServiceContext, rawQuery: unknown): Promise<Uint8Array> {
  const rows = await loadRows(ctx, rawQuery);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "MÜLLER ONE";
  const sheet = workbook.addWorksheet("Artikel");
  sheet.columns = COLUMNS.map((c) => ({ header: c.header, key: c.key, width: Math.max(12, c.header.length + 4) }));
  // GTIN und Artikelnummer als Text, damit führende Nullen erhalten bleiben
  sheet.getColumn("gtin").numFmt = "@";
  sheet.getColumn("articleNumber").numFmt = "@";
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  rows.forEach((r) => sheet.addRow(r));
  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer as ArrayBuffer);
}
