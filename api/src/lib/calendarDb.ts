import type { CalendarEntry, SchoolYear } from "@prisma/client";
import { prisma } from "./prisma.js";
import { formatDay, parseDay } from "./attendance.js";
import {
  addDays,
  daysBetween,
  noAttendanceReason,
  weekdayOf,
  type DayInfo,
  type EntryKind,
  type YearData,
} from "./calendar.js";

/// A school year read from the database, in the plain-data form the calendar logic works on.
export function toYearData(year: SchoolYear & { entries: CalendarEntry[] }): YearData {
  return {
    firstDay: formatDay(year.firstDay),
    lastDay: formatDay(year.lastDay),
    campusWeekdays: year.campusWeekdays,
    entries: year.entries.map((e) => ({
      kind: e.kind as EntryKind,
      name: e.name,
      startDate: formatDay(e.startDate),
      endDate: formatDay(e.endDate),
    })),
  };
}

/// Why attendance is not taken on `day` (YYYY-MM-DD): the name of the closure or teacher
/// training day that covers it, or "Homeschool day" or "Weekend". Null on a campus day, and
/// when the calendar has nothing to say — no school year entered for that date — so a
/// school that has not set its calendar up is not blocked by it.
export async function noAttendanceOn(schoolId: string, day: string): Promise<string | null> {
  const date = parseDay(day);
  const years = await prisma.schoolYear.findMany({
    where: {
      schoolId,
      OR: [
        { firstDay: { lte: date }, lastDay: { gte: date } },
        { entries: { some: { startDate: { lte: date }, endDate: { gte: date } } } },
      ],
    },
    include: { entries: true },
  });
  for (const year of years) {
    const reason = noAttendanceReason(toYearData(year), day);
    if (reason) return reason;
  }
  return null;
}

/// What the calendar says about each date from `from` to `to`, whichever school year it
/// falls in. A date inside a year's first and last day takes that year's answer; one outside
/// every year takes the answer of a year with an entry on it (a teacher training day before
/// classes begin); and anything else is no school, with no year behind it.
export async function calendarDays(schoolId: string, from: string, to: string): Promise<DayInfo[]> {
  const years = await prisma.schoolYear.findMany({
    where: { schoolId },
    include: { entries: true },
    orderBy: { firstDay: "asc" },
  });
  const data = years.map(toYearData);
  const answers = data.map((year) => daysBetween(year, from, to));

  const days: DayInfo[] = [];
  for (let i = 0, day = from; day <= to; i++, day = addDays(day, 1)) {
    const inside = data.findIndex((y) => y.firstDay <= day && day <= y.lastDay);
    const entry = inside >= 0 ? inside : answers.findIndex((a) => a[i]!.type !== "NO_SCHOOL");
    days.push(
      entry >= 0
        ? answers[entry]![i]!
        : { date: day, weekday: weekdayOf(day), type: "NO_SCHOOL", name: null, week: null },
    );
  }
  return days;
}
