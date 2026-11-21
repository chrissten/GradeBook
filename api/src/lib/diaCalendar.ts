import type { Prisma } from "@prisma/client";
import { parseDay } from "./attendance.js";
import type { CalendarEntryData, YearData } from "./calendar.js";

/* Duc in Altum's 2026-2027 academic calendar, as printed (the PDF on diaclassical.org).

   The printed calendar colours each day — on campus, homeschool, closed, special event —
   but does not name its closures. The head of school has confirmed two of them: 8
   December is the Feast of the Immaculate Conception (the school closes for major
   Catholic feasts), and the two special events are teacher training days, with no
   classes and no attendance. The other closures are named for the usual holiday or break
   on those dates; they are only labels, and an administrator can rename any of them on
   the calendar screen.

   On campus is Tuesday and Thursday; Monday, Wednesday and Friday are homeschool days.
   Classes begin Tuesday 18 August 2026 and end Thursday 20 May 2027; the teacher
   training day after that (21 May) is outside the year, as the one before it is. */

export const DIA_2026_27_NAME = "2026-2027";

export const DIA_2026_27: YearData = {
  firstDay: "2026-08-18",
  lastDay: "2027-05-20",
  campusWeekdays: [2, 4],
  entries: [
    { kind: "SPECIAL_EVENT", name: "Teacher training day", startDate: "2026-08-13", endDate: "2026-08-13" },
    { kind: "CLOSED", name: "Labor Day", startDate: "2026-09-07", endDate: "2026-09-07" },
    { kind: "CLOSED", name: "Fall Break", startDate: "2026-09-28", endDate: "2026-10-02" },
    { kind: "CLOSED", name: "Thanksgiving Break", startDate: "2026-11-23", endDate: "2026-11-27" },
    { kind: "CLOSED", name: "Feast of the Immaculate Conception", startDate: "2026-12-08", endDate: "2026-12-08" },
    { kind: "CLOSED", name: "Christmas Break", startDate: "2026-12-21", endDate: "2027-01-08" },
    { kind: "CLOSED", name: "Presidents' Day Break", startDate: "2027-02-15", endDate: "2027-02-19" },
    { kind: "CLOSED", name: "Spring Break", startDate: "2027-03-22", endDate: "2027-03-31" },
    { kind: "SPECIAL_EVENT", name: "Teacher training day", startDate: "2027-05-21", endDate: "2027-05-21" },
    { kind: "CLOSED", name: "Memorial Day", startDate: "2027-05-31", endDate: "2027-05-31" },
  ] satisfies CalendarEntryData[],
};

/// What `prisma.schoolYear.create` needs to enter the printed 2026-27 calendar for a
/// school: the year, its campus days, and every closure and event. Shared by the
/// "start from the printed calendar" button and the demo seed, so the two cannot drift.
export function dia2026YearData(
  schoolId: string,
  name: string = DIA_2026_27_NAME,
): Prisma.SchoolYearUncheckedCreateInput {
  return {
    schoolId,
    name,
    firstDay: parseDay(DIA_2026_27.firstDay),
    lastDay: parseDay(DIA_2026_27.lastDay),
    campusWeekdays: DIA_2026_27.campusWeekdays,
    entries: {
      create: DIA_2026_27.entries.map((e) => ({
        kind: e.kind,
        name: e.name,
        startDate: parseDay(e.startDate),
        endDate: parseDay(e.endDate),
      })),
    },
  };
}
