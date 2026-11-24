import type { CalendarDayType, CalendarEntryKind } from "./types";

export const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

/// The days a school week can be on campus: Monday to Friday.
export const SCHOOL_WEEKDAYS = [1, 2, 3, 4, 5];

/// "Tuesday and Thursday", "Monday, Wednesday and Friday".
export function weekdayList(weekdays: number[]): string {
  const names = [...weekdays].sort((a, b) => a - b).map((d) => WEEKDAY_NAMES[d] ?? "");
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export const KIND_LABEL: Record<CalendarEntryKind, string> = {
  CLOSED: "Closed",
  SPECIAL_EVENT: "Teacher training day",
};

export const KIND_HINT: Record<CalendarEntryKind, string> = {
  CLOSED: "A holiday, break or feast day, or a day the school is shut. Not made up.",
  SPECIAL_EVENT: "No classes, so no lessons, no homework due and no attendance. Not a holiday.",
};

export const DAY_LABEL: Record<CalendarDayType, string> = {
  CAMPUS: "On campus",
  HOMESCHOOL: "Homeschool day",
  CLOSED: "Closed",
  SPECIAL_EVENT: "Teacher training day",
  NO_SCHOOL: "No school",
};

/// The calendar's days are text (YYYY-MM-DD) so no timezone can move one; this reads
/// one as a local date only to print it.
const asDate = (day: string) => new Date(`${day}T00:00:00`);

/// An assignment's date as the calendar day it means. The server keeps it as midnight UTC, so
/// reading it through the browser's own timezone would show the day before in the Americas.
export const dayOnly = (iso: string, options?: Intl.DateTimeFormatOptions) =>
  asDate(iso.slice(0, 10)).toLocaleDateString(undefined, options);

export function formatDay(day: string, long = false): string {
  return asDate(day).toLocaleDateString(undefined, {
    weekday: long ? "long" : "short",
    month: "short",
    day: "numeric",
    ...(long ? { year: "numeric" } : {}),
  });
}

/// "Mon Sep 28 – Fri Oct 2", or just the one day.
export function formatRange(start: string, end: string): string {
  return start === end ? formatDay(start) : `${formatDay(start)} – ${formatDay(end)}`;
}

/// The first and last day of the month that holds `day`, as text.
export function monthBounds(day: string): { first: string; last: string } {
  const [year, month] = day.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, "0");
  return { first: `${year}-${mm}-01`, last: `${year}-${mm}-${String(last).padStart(2, "0")}` };
}

export const monthTitle = (month: string) =>
  asDate(`${month}-01`).toLocaleDateString(undefined, { month: "long", year: "numeric" });

/// Today on this computer's clock, as a calendar day.
export function today(): string {
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
