import ExcelJS from "exceljs";
import Papa from "papaparse";
import { ValidationError } from "@/server/errors";

export const IMPORT_LIMITS = {
  maxFileBytes: 10 * 1024 * 1024,
  maxRows: 10_000,
  maxColumns: 100,
} as const;

export type ParsedTable = { headers: string[]; rows: Record<string, string>[] };

/**
 * Dekodiert CSV-Dateien. Excel speichert CSV in Deutschland häufig als Windows-1252;
 * enthält die Datei kein gültiges UTF-8, wird daher Windows-1252 verwendet.
 */
export function decodeText(buffer: Uint8Array): string {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    return text.replace(/^﻿/, "");
  } catch {
    return new TextDecoder("windows-1252").decode(buffer);
  }
}

function normalizeHeaders(raw: string[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((h, i) => {
    let name = (h ?? "").toString().trim() || `Spalte ${i + 1}`;
    const count = seen.get(name) ?? 0;
    seen.set(name, count + 1);
    if (count > 0) name = `${name} (${count + 1})`;
    return name;
  });
}

function toTable(headerRow: string[], dataRows: string[][]): ParsedTable {
  const headers = normalizeHeaders(headerRow);
  if (headers.length > IMPORT_LIMITS.maxColumns) {
    throw new ValidationError(`Die Datei hat mehr als ${IMPORT_LIMITS.maxColumns} Spalten.`);
  }
  const rows = dataRows
    .filter((r) => r.some((c) => (c ?? "").toString().trim() !== ""))
    .map((r) => Object.fromEntries(headers.map((h, i) => [h, (r[i] ?? "").toString().trim()])));
  if (rows.length === 0) throw new ValidationError("Die Datei enthält keine Datenzeilen.");
  if (rows.length > IMPORT_LIMITS.maxRows) {
    throw new ValidationError(
      `Die Datei enthält ${rows.length} Zeilen. Maximal ${IMPORT_LIMITS.maxRows} Zeilen je Import – bitte aufteilen.`,
    );
  }
  return { headers, rows };
}

export function parseCsv(buffer: Uint8Array): ParsedTable {
  const text = decodeText(buffer);
  const result = Papa.parse<string[]>(text, { skipEmptyLines: "greedy", delimitersToGuess: [";", ",", "\t", "|"] });
  if (result.errors.length && result.data.length === 0) {
    throw new ValidationError(`CSV-Datei konnte nicht gelesen werden: ${result.errors[0].message}`);
  }
  const [header, ...data] = result.data;
  if (!header) throw new ValidationError("Die CSV-Datei ist leer.");
  return toTable(header, data);
}

function cellToString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") {
    // Große Ganzzahlen (z. B. GTINs) nicht in Exponentialschreibweise ausgeben
    return Number.isInteger(value) ? value.toFixed(0) : String(value);
  }
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "ja" : "nein";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    if ("richText" in value) return value.richText.map((r) => r.text).join("");
    if ("result" in value) return cellToString(value.result as ExcelJS.CellValue);
    if ("text" in value) return String(value.text);
    if ("error" in value) return "";
  }
  return String(value);
}

export async function parseXlsx(buffer: Uint8Array): Promise<ParsedTable> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new ValidationError("Die Excel-Datei konnte nicht gelesen werden. Bitte als .xlsx speichern.");
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new ValidationError("Die Excel-Datei enthält kein Tabellenblatt.");
  const matrix: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values: string[] = [];
    for (let c = 1; c <= Math.min(row.cellCount, IMPORT_LIMITS.maxColumns + 1); c++) {
      values.push(cellToString(row.getCell(c).value));
    }
    matrix.push(values);
  });
  const [header, ...data] = matrix;
  if (!header) throw new ValidationError("Das erste Tabellenblatt ist leer.");
  return toTable(header, data);
}

export async function parseImportFile(fileName: string, buffer: Uint8Array): Promise<ParsedTable> {
  if (buffer.byteLength > IMPORT_LIMITS.maxFileBytes) {
    throw new ValidationError("Die Datei ist größer als 10 MB.");
  }
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".csv") || lower.endsWith(".txt")) return parseCsv(buffer);
  if (lower.endsWith(".xlsx")) return parseXlsx(buffer);
  throw new ValidationError("Nicht unterstütztes Dateiformat. Erlaubt sind .csv und .xlsx.");
}
