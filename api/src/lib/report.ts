import ExcelJS from "exceljs";
import type { FastifyReply } from "fastify";

/* The shared bits of every export. Reports are spreadsheets on purpose: the
   school already lives in them, the import path speaks the same format, and a
   file somebody can sort and filter beats a PDF nobody can do anything with. */

export const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/// Excel refuses a sheet name over 31 characters or carrying []:*?/\, and
/// silently mangling one is worse than shortening it here.
export function sheetName(name: string, fallback = "Sheet") {
  const clean = name.replace(/[[\]:*?/\\]/g, " ").trim();
  return (clean || fallback).slice(0, 31);
}

/// A safe, recognisable download name: "Math 7 — Quarter 1" becomes
/// "Math-7-Quarter-1-grades.xlsx".
export function fileName(...parts: string[]) {
  const stem = parts
    .join("-")
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "");
  return `${stem || "report"}.xlsx`;
}

/// The title block every sheet opens with, so a printed page says what it is and
/// when it was true. A grade export with no date on it is a rumour.
export function titleBlock(sheet: ExcelJS.Worksheet, title: string, lines: string[]) {
  const heading = sheet.addRow([title]);
  heading.font = { bold: true, size: 14 };
  for (const line of lines) {
    sheet.addRow([line]).font = { color: { argb: "FF64748B" }, size: 10 };
  }
  sheet.addRow([]);
}

/// Bold header row, frozen so it stays put, and columns wide enough to read.
export function headerRow(sheet: ExcelJS.Worksheet, headers: (string | number)[], widths?: number[]) {
  const row = sheet.addRow(headers);
  row.font = { bold: true };
  row.alignment = { vertical: "bottom", wrapText: true };
  sheet.views = [{ state: "frozen", ySplit: row.number, xSplit: 1 }];
  headers.forEach((header, index) => {
    const column = sheet.getColumn(index + 1);
    const width = widths?.[index] ?? Math.min(Math.max(String(header).length + 4, 12), 32);
    column.width = Math.max(column.width ?? 0, width);
  });
  return row;
}

/// What one mark reads as in a report: the number, the code, or nothing at all.
export function markText(
  score: { points: number | null; code: string | null; isLate?: boolean } | undefined,
) {
  if (!score) return "";
  if (score.points !== null) return score.isLate ? `${score.points} (late)` : score.points;
  return score.code ?? "";
}

export const percentCell = (value: number | null) => (value === null ? "" : value);

export async function sendWorkbook(
  reply: FastifyReply,
  workbook: ExcelJS.Workbook,
  name: string,
) {
  const buffer = await workbook.xlsx.writeBuffer();
  return reply
    .header("content-type", XLSX_MIME)
    .header("content-disposition", `attachment; filename="${name}"`)
    .send(Buffer.from(buffer));
}

export function newWorkbook(creator: string) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = creator;
  workbook.created = new Date();
  return workbook;
}

/// Reports print dates, not timestamps: nobody wants to read an ISO string in a
/// spreadsheet cell.
export const dateText = (value: Date | string | null | undefined) => {
  if (!value) return "";
  const date = typeof value === "string" ? new Date(value) : value;
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
};
