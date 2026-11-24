import { badRequest } from "./errors.js";

/* The school calendar: what kind of day is any given date?

   Duc in Altum is on campus two days a week (Tuesday and Thursday) and works at home
   the other three. Lesson plans, homework due dates and each student's daily task list
   all need to know which is which, so this file is the one place that answers it. Every
   class meets on the same two days, and a closed day is never made up, so a date's kind
   depends on the school year alone.

   It touches no database: it is handed a school year and its entries as plain data and
   answers questions about it, which is what lets a test replay the printed calendar
   day by day. Days are `YYYY-MM-DD` text, never `Date` objects, so no timezone can move
   one — the same reason attendance holds a calendar day as text. */

export type EntryKind = "CLOSED" | "SPECIAL_EVENT";

/// What a date turns out to be.
///
/// CAMPUS and HOMESCHOOL are the two kinds of lesson day. CLOSED is a break or holiday.
/// SPECIAL_EVENT is a day with no classes that is not a holiday either: a teacher
/// training day. NO_SCHOOL is everything the calendar says nothing about: weekends, and
/// weekdays outside the year.
export type DayType = "CAMPUS" | "HOMESCHOOL" | "CLOSED" | "SPECIAL_EVENT" | "NO_SCHOOL";

export interface CalendarEntryData {
  kind: EntryKind;
  name: string;
  startDate: string;
  endDate: string;
}

export interface YearData {
  firstDay: string;
  lastDay: string;
  /// 1 = Monday ... 5 = Friday.
  campusWeekdays: number[];
  entries: CalendarEntryData[];
}

export interface DayInfo {
  date: string;
  /// 0 = Sunday ... 6 = Saturday.
  weekday: number;
  type: DayType;
  /// The entry that decided it ("Thanksgiving Break"), when one did.
  name: string | null;
  /// The instructional week it falls in, counted from 1 across the year and skipping
  /// weeks with no lessons — the "Week" column on the printed calendar. Null for a
  /// weekend and for a week that has no lesson day.
  week: number | null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/// Whether `text` is a real calendar day.
export function isDay(text: string): boolean {
  if (!DAY.test(text)) return false;
  const date = new Date(`${text}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

const toDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
const toDay = (date: Date) => date.toISOString().slice(0, 10);

export function addDays(day: string, count: number): string {
  const date = toDate(day);
  date.setUTCDate(date.getUTCDate() + count);
  return toDay(date);
}

/// 0 = Sunday ... 6 = Saturday.
export const weekdayOf = (day: string) => toDate(day).getUTCDay();

/// The Sunday that starts the week `day` is in. Weeks run Sunday to Saturday on the
/// printed calendar.
export const weekStart = (day: string) => addDays(day, -weekdayOf(day));

export const isLessonDay = (type: DayType) => type === "CAMPUS" || type === "HOMESCHOOL";

/// The most recently started of the entries, so a one-day change inside a longer one
/// wins over it.
function mostSpecific(entries: CalendarEntryData[]): CalendarEntryData | undefined {
  return entries.reduce<CalendarEntryData | undefined>(
    (best, entry) => (!best || entry.startDate >= best.startDate ? entry : best),
    undefined,
  );
}

/// The type of one day, before week numbers.
///
/// In order: a closure (weekdays only — a weekend is never a school day, so it stays a
/// weekend inside a break), then a special event. With nothing to say, a weekend is no
/// school, a weekday outside the year is no school, and any other weekday follows the
/// pattern: on campus if its weekday is one of the campus days, otherwise at home.
function resolve(year: YearData, day: string): { type: DayType; name: string | null } {
  const weekday = weekdayOf(day);
  const weekend = weekday === 0 || weekday === 6;
  const covering = year.entries.filter((e) => e.startDate <= day && day <= e.endDate);

  if (!weekend) {
    const closed = mostSpecific(covering.filter((e) => e.kind === "CLOSED"));
    if (closed) return { type: "CLOSED", name: closed.name };
  }

  const event = mostSpecific(covering.filter((e) => e.kind === "SPECIAL_EVENT"));
  if (event) return { type: "SPECIAL_EVENT", name: event.name };

  if (weekend || day < year.firstDay || day > year.lastDay) {
    return { type: "NO_SCHOOL", name: null };
  }
  return { type: year.campusWeekdays.includes(weekday) ? "CAMPUS" : "HOMESCHOOL", name: null };
}

/// Every day the calendar has anything to say about, as the first and last of them.
function span(year: YearData): [string, string] {
  let first = year.firstDay;
  let last = year.lastDay;
  for (const entry of year.entries) {
    if (entry.startDate < first) first = entry.startDate;
    if (entry.endDate > last) last = entry.endDate;
  }
  return [first, last];
}

/// Instructional weeks, keyed by the Sunday that starts them. A week is counted when it
/// holds at least one lesson day.
export function instructionalWeeks(year: YearData): Map<string, number> {
  const weeks = new Map<string, number>();
  const [first, last] = span(year);
  let next = 1;
  for (let day = weekStart(first); day <= last; day = addDays(day, 7)) {
    let lessons = false;
    for (let offset = 0; offset < 7 && !lessons; offset++) {
      lessons = isLessonDay(resolve(year, addDays(day, offset)).type);
    }
    if (lessons) weeks.set(day, next++);
  }
  return weeks;
}

/// What each day from `from` to `to` (inclusive) is.
export function daysBetween(year: YearData, from: string, to: string): DayInfo[] {
  const weeks = instructionalWeeks(year);
  const days: DayInfo[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const { type, name } = resolve(year, day);
    const weekday = weekdayOf(day);
    days.push({
      date: day,
      weekday,
      type,
      name,
      week: weekday === 0 || weekday === 6 ? null : (weeks.get(weekStart(day)) ?? null),
    });
  }
  return days;
}

export function dayInfo(year: YearData, day: string): DayInfo {
  return daysBetween(year, day, day)[0]!;
}

export interface YearSummary {
  campusDays: number;
  homeschoolDays: number;
  closedDays: number;
  specialEvents: number;
  weeks: number;
}

/// The totals for a year, first day to last — "64 days on campus, 94 at home".
export function summarizeYear(year: YearData): YearSummary {
  const days = daysBetween(year, year.firstDay, year.lastDay);
  const count = (type: DayType) => days.filter((d) => d.type === type).length;
  return {
    campusDays: count("CAMPUS"),
    homeschoolDays: count("HOMESCHOOL"),
    closedDays: count("CLOSED"),
    specialEvents: count("SPECIAL_EVENT"),
    weeks: instructionalWeeks(year).size,
  };
}

/* --- Checking what an administrator typed -------------------------------------- */

/// A year can run a little over twelve months and no longer; the cap also keeps a typo
/// (2062 for 2026) from asking for tens of thousands of days.
const MAX_YEAR_DAYS = 400;
/// An entry may reach this far outside the year, for an orientation before the first
/// day or a make-up day after the last.
const MAX_ENTRY_REACH_DAYS = 120;

const daysApart = (from: string, to: string) =>
  Math.round((toDate(to).getTime() - toDate(from).getTime()) / 86_400_000);

/// The campus weekdays, sorted and without repeats; throws if one is not Monday to Friday.
export function normalizeWeekdays(weekdays: number[]): number[] {
  const unique = [...new Set(weekdays)].sort((a, b) => a - b);
  if (unique.some((d) => !Number.isInteger(d) || d < 1 || d > 5)) {
    throw badRequest("Campus days are Monday (1) to Friday (5)");
  }
  return unique;
}

export function checkYear(year: { firstDay: string; lastDay: string; campusWeekdays: number[] }) {
  if (!isDay(year.firstDay) || !isDay(year.lastDay)) throw badRequest("Dates are written YYYY-MM-DD");
  if (year.lastDay < year.firstDay) throw badRequest("A school year has to end after it starts");
  if (daysApart(year.firstDay, year.lastDay) > MAX_YEAR_DAYS) {
    throw badRequest("A school year cannot be longer than about thirteen months");
  }
  if (normalizeWeekdays(year.campusWeekdays).length === 0) {
    throw badRequest("Choose at least one day on campus");
  }
}

export function checkEntry(
  year: { firstDay: string; lastDay: string },
  entry: { startDate: string; endDate: string; name: string },
) {
  if (!isDay(entry.startDate) || !isDay(entry.endDate)) throw badRequest("Dates are written YYYY-MM-DD");
  if (entry.endDate < entry.startDate) throw badRequest("An entry has to end on or after its first day");
  if (!entry.name.trim()) throw badRequest("Give it a name");
  if (
    daysApart(year.firstDay, entry.startDate) < -MAX_ENTRY_REACH_DAYS ||
    daysApart(entry.endDate, year.lastDay) < -MAX_ENTRY_REACH_DAYS
  ) {
    throw badRequest("That is too far outside the school year");
  }
}

/// Why there are no classes on `day`, when the calendar says so outright: the name of the
/// closure or training day. Null for an ordinary day, and for a day the calendar simply
/// does not cover — a weekend, or a date outside any year — which it has no opinion on.
export function noClassesReason(year: YearData, day: string): string | null {
  const { type, name } = dayInfo(year, day);
  return type === "CLOSED" || type === "SPECIAL_EVENT" ? (name ?? "No classes") : null;
}

/// Why attendance is not taken on `day`, or null when it is. Attendance is taken only on
/// a campus day: not on a closure or training day, not on a homeschool day, and not on a
/// weekend inside the school year. A weekday outside the year, or a date no year covers,
/// gets no answer here (null), so a school that has not entered its calendar is not blocked.
export function noAttendanceReason(year: YearData, day: string): string | null {
  const closed = noClassesReason(year, day);
  if (closed) return closed;
  const { type } = dayInfo(year, day);
  if (type === "HOMESCHOOL") return "Homeschool day";
  if (type === "NO_SCHOOL" && day >= year.firstDay && day <= year.lastDay) return "Weekend";
  return null;
}
