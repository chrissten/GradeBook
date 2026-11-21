import type { CalendarEntry, SchoolYear } from "@prisma/client";
import { prisma } from "./prisma.js";
import { formatDay, parseDay } from "./attendance.js";
import { noClassesReason, type EntryKind, type YearData } from "./calendar.js";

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

/// Why the school has no classes on `day` (YYYY-MM-DD): the name of the closure or teacher
/// training day that covers it. Null on an ordinary day, and when the calendar has nothing
/// to say — no school year entered for that date, or a weekend — so a school that has not
/// set its calendar up is not blocked by it.
export async function noClassesOn(schoolId: string, day: string): Promise<string | null> {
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
    const reason = noClassesReason(toYearData(year), day);
    if (reason) return reason;
  }
  return null;
}
