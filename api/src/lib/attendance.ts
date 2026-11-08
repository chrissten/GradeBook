import type { AttendanceStatus } from "@prisma/client";
import { badRequest } from "./errors.js";

/// The school's five attendance codes. The short form is what is written on the
/// roll (and what the screens show); the long form is for reading aloud.
export const ATTENDANCE_CODES: Record<AttendanceStatus, { code: string; label: string }> = {
  PRESENT: { code: "P", label: "Present" },
  TARDY: { code: "T", label: "Tardy" },
  ABSENT: { code: "A", label: "Absent" },
  MIDDAY_ARRIVAL: { code: "MDA", label: "Midday arrival" },
  MIDDAY_DEPARTURE: { code: "MDD", label: "Midday departure" },
};

export const ATTENDANCE_STATUSES = Object.keys(ATTENDANCE_CODES) as AttendanceStatus[];

/// Whether the student was on campus at some point that day. Only a full absence
/// says no: a tardy student, and one who arrived or left at midday, were here.
/// This is the question missing work turns on (MWP "present" vs MWA "absent").
export function wasOnCampus(status: AttendanceStatus): boolean {
  return status !== "ABSENT";
}

/// Reads a calendar day written YYYY-MM-DD. A day has no time or timezone, so it is
/// held as midnight UTC — which is what a Postgres `date` column stores and returns.
export function parseDay(text: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw badRequest("Dates are written YYYY-MM-DD");
  const date = new Date(`${text}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
    throw badRequest(`${text} is not a real date`);
  }
  return date;
}

export const formatDay = (date: Date) => date.toISOString().slice(0, 10);

/// Today's date on the school's own clock — the day attendance is being taken for,
/// which is not the server's UTC day in the evening.
export function todayIn(timezone: string, at = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

export interface AttendanceSummary {
  /// Days with a record at all.
  recorded: number;
  counts: Record<AttendanceStatus, number>;
}

export function summarize(records: { status: AttendanceStatus }[]): AttendanceSummary {
  const counts = Object.fromEntries(ATTENDANCE_STATUSES.map((s) => [s, 0])) as Record<
    AttendanceStatus,
    number
  >;
  for (const record of records) counts[record.status] += 1;
  return { recorded: records.length, counts };
}
