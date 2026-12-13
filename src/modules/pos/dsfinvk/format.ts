import Decimal from "decimal.js";
import { INDEX_XML_2_4 } from "./assets";

/**
 * Tabellenbeschreibung und CSV-Format der DSFinV-K 2.4.
 *
 * Spalten, Reihenfolge, Typen und Längen werden direkt aus der amtlichen index.xml gelesen, damit
 * Export und Beschreibung nie auseinanderlaufen. Format laut index.xml: UTF-8, Spaltentrenner „;“,
 * Satzende CRLF, Text in Anführungszeichen, Dezimalkomma, Kopfzeile in Zeile 1, Daten ab Zeile 2.
 */

export type Column = { name: string; type: "text"; maxLength: number } | { name: string; type: "number"; accuracy: number };
export type TableDef = { file: string; name: string; columns: Column[] };

const tag = (xml: string, name: string) => xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1] ?? null;

export function parseIndexXml(xml: string): TableDef[] {
  return [...xml.matchAll(/<Table>([\s\S]*?)<\/Table>/g)].map(([, t]) => {
    const columns = [...t!.matchAll(/<VariableColumn>([\s\S]*?)<\/VariableColumn>/g)].map(([, c]): Column => {
      const name = tag(c!, "Name")!;
      if (c!.includes("<AlphaNumeric")) return { name, type: "text", maxLength: Number(tag(c!, "MaxLength") ?? 255) };
      return { name, type: "number", accuracy: Number(tag(c!, "Accuracy") ?? 0) };
    });
    return { file: tag(t!, "URL")!, name: tag(t!, "Name")!, columns };
  });
}

export const TABLES: TableDef[] = parseIndexXml(INDEX_XML_2_4);
export const TABLE_FILES = TABLES.map((t) => t.file);
export type TableFile = (typeof TABLE_FILES)[number];

export type CellValue = string | number | Decimal | null | undefined;
export type Row = Record<string, CellValue>;

/** Text: in Anführungszeichen, innere Anführungszeichen verdoppelt, Zeilenumbrüche entfernt, auf die zulässige Länge gekürzt. */
export function formatText(v: CellValue, maxLength: number): string {
  if (v === null || v === undefined) return "";
  const s = String(v).replace(/[\r\n]+/g, " ");
  return `"${[...s].slice(0, maxLength).join("").replace(/"/g, '""')}"`;
}

/** Zahl mit fester Nachkommastellenzahl, Dezimalkomma, ohne Tausenderpunkte. Leer bleibt leer. */
export function formatNumber(v: CellValue, accuracy: number): string {
  if (v === null || v === undefined || v === "") return "";
  return new Decimal(v instanceof Decimal ? v : String(v)).toFixed(accuracy, Decimal.ROUND_HALF_UP).replace(".", ",");
}

/** Schreibt eine Tabelle als CSV. Unbekannte Spalten sind ein Programmfehler und brechen ab. */
export function toCsv(table: TableDef, rows: Row[]): string {
  const known = new Set(table.columns.map((c) => c.name));
  const lines = [table.columns.map((c) => c.name).join(";")];
  for (const row of rows) {
    for (const k of Object.keys(row)) if (!known.has(k)) throw new Error(`DSFinV-K: Spalte ${k} gibt es in ${table.file} nicht.`);
    lines.push(table.columns.map((c) => (c.type === "text" ? formatText(row[c.name], c.maxLength) : formatNumber(row[c.name], c.accuracy))).join(";"));
  }
  return lines.join("\r\n") + "\r\n";
}

export function tableByFile(file: string): TableDef {
  const t = TABLES.find((x) => x.file === file);
  if (!t) throw new Error(`DSFinV-K: Tabelle ${file} unbekannt.`);
  return t;
}

/** index.xml mit eingetragenem Datenlieferanten (mit BOM, wie das Original). */
export function indexXml(supplier: { name: string; location: string; comment: string }): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const block = `<DataSupplier>\r\n    <Name>${esc(supplier.name)}</Name>\r\n    <Location>${esc(supplier.location)}</Location>\r\n    <Comment>${esc(supplier.comment)}</Comment>\r\n  </DataSupplier>`;
  return "﻿" + INDEX_XML_2_4.replace(/<DataSupplier>[\s\S]*?<\/DataSupplier>/, block);
}
