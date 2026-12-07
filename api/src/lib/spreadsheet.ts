import ExcelJS from "exceljs";
import { badRequest } from "./errors.js";

export interface SheetRow {
  rowNumber: number;
  cells: (string | number | null)[];
}

export interface ParsedSheet {
  header: string[];
  rows: SheetRow[];
}

const cellText = (value: ExcelJS.CellValue): string | number | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    // Formulas arrive as { formula, result }; the result is what a teacher sees.
    if ("result" in value && value.result !== undefined) return cellText(value.result as ExcelJS.CellValue);
    if ("richText" in value) return value.richText.map((r) => r.text).join("");
    if ("text" in value) return String(value.text);
  }
  return String(value);
};

/// Reads the first worksheet of an .xlsx, or a .csv, into a header row and the
/// rows under it. Anything past the last header column is ignored: teachers keep
/// notes off to the side of a spreadsheet and they are not data.
export async function parseSpreadsheet(
  buffer: Buffer,
  fileName: string,
): Promise<ParsedSheet> {
  const workbook = new ExcelJS.Workbook();
  const lower = fileName.toLowerCase();

  if (lower.endsWith(".csv")) {
    const { Readable } = await import("node:stream");
    await workbook.csv.read(Readable.from(buffer.toString("utf8")));
  } else if (lower.endsWith(".xlsx") || lower.endsWith(".xlsm")) {
    // exceljs types its own Buffer; the runtime wants exactly what we have.
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } else {
    throw badRequest("Upload a .xlsx or .csv file");
  }

  const sheet = workbook.worksheets[0];
  if (!sheet) throw badRequest("That file has no sheets in it");

  const rows: SheetRow[] = [];
  let header: string[] = [];

  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const values = (row.values as ExcelJS.CellValue[]).slice(1).map(cellText);

    if (header.length === 0) {
      header = values.map((v) => (v === null ? "" : String(v).trim()));
      return;
    }
    // A row with nothing in it is a spacer, not a student.
    if (values.every((v) => v === null || String(v).trim() === "")) return;

    rows.push({ rowNumber, cells: values.slice(0, header.length) });
  });

  if (header.length === 0) throw badRequest("That file is empty");
  return { header, rows };
}

/// Header words that mean "this column says who the row is about".
const IDENTITY_HEADERS = [
  "student",
  "student name",
  "name",
  "student id",
  "student number",
  "id",
  "number",
];

export function findIdentityColumn(header: string[]): number {
  const index = header.findIndex((h) => IDENTITY_HEADERS.includes(h.trim().toLowerCase()));
  // Failing a recognisable header, the first column is who the row is about —
  // which is how every gradebook export in the wild is laid out.
  return index === -1 ? 0 : index;
}

export interface StudentKey {
  id: string;
  studentNumber: string | null;
  firstName: string;
  lastName: string;
}

/// Matches a spreadsheet cell to a student on the roster. Student number wins
/// when there is one, then "Last, First", then "First Last" — and an ambiguous
/// name matches nothing rather than the wrong child.
export function matchStudent(
  value: string,
  roster: StudentKey[],
): { student: StudentKey | null; reason?: string } {
  const text = value.trim();
  if (!text) return { student: null, reason: "No student in this row" };

  const byNumber = roster.filter(
    (s) => s.studentNumber && s.studentNumber.toLowerCase() === text.toLowerCase(),
  );
  if (byNumber.length === 1) return { student: byNumber[0] };

  const normalise = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
  const target = normalise(text);

  const candidates = roster.filter((s) => {
    const last = normalise(s.lastName);
    const first = normalise(s.firstName);
    return (
      target === `${last}, ${first}` ||
      target === `${last} ${first}` ||
      target === `${first} ${last}`
    );
  });

  if (candidates.length === 1) return { student: candidates[0] };
  if (candidates.length > 1) {
    return { student: null, reason: `"${text}" matches more than one student on this roster` };
  }
  return { student: null, reason: `No student on this roster matches "${text}"` };
}

export interface CellReading {
  points: number | null;
  codeId: string | null;
  /// Points written with "L" or "late" after them ("9L", "9 late"): handed in late.
  isLate: boolean;
  skip: boolean;
  error?: string;
}

/// Turns one cell into a mark. A blank cell is left alone rather than cleared —
/// a spreadsheet with a gap in it usually means "I did not grade that one", not
/// "delete what is there".
/// "9L", "9 l", "9 late" (any case): nine points, handed in late. Null for anything else. The grid
/// reads the same thing as you type it.
export function readLatePoints(text: string): number | null {
  const match = /^(\d+(?:\.\d+)?)\s*(?:l|late)$/i.exec(text.trim());
  return match ? Number(match[1]) : null;
}

/// How a mark is written in a cell, so a downloaded sheet reads back in as the same mark.
export function markText(mark: { points: number | null; isLate: boolean; code: string | null }) {
  if (mark.points !== null) return mark.isLate ? `${mark.points}L` : mark.points;
  return mark.code ?? "";
}

export function readCell(
  raw: string | number | null,
  codes: { id: string; code: string; label: string }[],
): CellReading {
  if (raw === null) return { points: null, codeId: null, isLate: false, skip: true };
  const text = String(raw).trim();
  if (text === "") return { points: null, codeId: null, isLate: false, skip: true };

  // An explicit dash is the one way to say "clear this mark".
  if (text === "-" || text === "—") return { points: null, codeId: null, isLate: false, skip: false };

  if (typeof raw === "number") return { points: raw, codeId: null, isLate: false, skip: false };

  const late = readLatePoints(text);
  if (late !== null) return { points: late, codeId: null, isLate: true, skip: false };

  const numeric = Number(text.replace(/[%\s]/g, ""));
  if (!Number.isNaN(numeric) && text !== "") return { points: numeric, codeId: null, isLate: false, skip: false };

  const match = codes.find(
    (c) =>
      c.code.toLowerCase() === text.toLowerCase() || c.label.toLowerCase() === text.toLowerCase(),
  );
  if (match) return { points: null, codeId: match.id, isLate: false, skip: false };

  return {
    points: null,
    codeId: null,
    isLate: false,
    skip: true,
    error: `"${text}" is neither a number nor one of this school's grade codes`,
  };
}
