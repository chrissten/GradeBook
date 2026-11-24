import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  addDays,
  checkEntry,
  checkYear,
  daysBetween,
  dayInfo,
  instructionalWeeks,
  noAttendanceReason,
  noClassesReason,
  normalizeWeekdays,
  summarizeYear,
  weekdayOf,
  type DayType,
  type YearData,
} from "./calendar.js";
import { DIA_2026_27 } from "./diaCalendar.js";

/// Every date on the printed 2026-27 calendar and the colour it was given, read off the
/// PDF cell by cell (303 dates: August 2026 to May 2027, weekends and blank cells too).
const printed = JSON.parse(
  readFileSync(new URL("./fixtures/dia-2026-27-printed.json", import.meta.url), "utf8"),
) as Record<string, DayType>;

test("every date on the printed calendar comes out as printed", () => {
  const wrong: string[] = [];
  for (const [date, expected] of Object.entries(printed)) {
    const got = dayInfo(DIA_2026_27, date).type;
    if (got !== expected) wrong.push(`${date}: printed ${expected}, calendar says ${got}`);
  }
  assert.deepEqual(wrong, []);
  assert.equal(Object.keys(printed).length, 303);
});

test("the printed week numbers match, and a week with no lessons has none", () => {
  // The Sunday that starts each numbered week on the printed calendar.
  const sundays = [
    "2026-08-16", "2026-08-23", "2026-08-30", "2026-09-06", "2026-09-13", "2026-09-20",
    "2026-10-04", "2026-10-11", "2026-10-18", "2026-10-25",
    "2026-11-01", "2026-11-08", "2026-11-15", "2026-11-29",
    "2026-12-06", "2026-12-13",
    "2027-01-10", "2027-01-17", "2027-01-24", "2027-01-31",
    "2027-02-07", "2027-02-21", "2027-02-28",
    "2027-03-07", "2027-03-14", "2027-03-28",
    "2027-04-04", "2027-04-11", "2027-04-18", "2027-04-25",
    "2027-05-02", "2027-05-09", "2027-05-16",
  ];
  const weeks = instructionalWeeks(DIA_2026_27);
  assert.deepEqual(
    [...weeks.keys()],
    sundays,
    "the same weeks are numbered, and no others",
  );
  assert.deepEqual([...weeks.values()], sundays.map((_, i) => i + 1));
});

test("a day carries its week number, and a weekend carries none", () => {
  assert.equal(dayInfo(DIA_2026_27, "2026-08-18").week, 1); // the first Tuesday
  assert.equal(dayInfo(DIA_2026_27, "2027-05-20").week, 33);
  assert.equal(dayInfo(DIA_2026_27, "2026-08-22").week, null); // Saturday
  assert.equal(dayInfo(DIA_2026_27, "2026-09-29").week, null); // Fall Break week
  // The orientation event the week before classes does not make that week a school week.
  assert.equal(dayInfo(DIA_2026_27, "2026-08-13").week, null);
  // Thanksgiving week is skipped, so the week after it is 14, as printed.
  assert.equal(dayInfo(DIA_2026_27, "2026-11-30").week, 14);
});

test("the year adds up to 64 days on campus and 94 at home over 33 weeks", () => {
  assert.deepEqual(summarizeYear(DIA_2026_27), {
    campusDays: 64,
    homeschoolDays: 94,
    // 41 closed days are printed, but Memorial Day (31 May) is after the last day.
    closedDays: 40,
    // Both teacher training days fall outside the year: one before the first day, one after
    // the last.
    specialEvents: 0,
    weeks: 33,
  });
});

test("Tuesday and Thursday are on campus; the other weekdays are at home", () => {
  assert.equal(dayInfo(DIA_2026_27, "2026-08-18").type, "CAMPUS"); // Tuesday
  assert.equal(dayInfo(DIA_2026_27, "2026-08-19").type, "HOMESCHOOL"); // Wednesday
  assert.equal(dayInfo(DIA_2026_27, "2026-08-20").type, "CAMPUS"); // Thursday
  assert.equal(dayInfo(DIA_2026_27, "2026-08-21").type, "HOMESCHOOL"); // Friday
  assert.equal(dayInfo(DIA_2026_27, "2026-08-24").type, "HOMESCHOOL"); // Monday
});

test("a closure names itself, beats the pattern, and leaves the weekend alone", () => {
  const thanksgiving = dayInfo(DIA_2026_27, "2026-11-24"); // a Tuesday
  assert.equal(thanksgiving.type, "CLOSED");
  assert.equal(thanksgiving.name, "Thanksgiving Break");
  // The Saturday inside Christmas Break is a weekend, not a closed school day.
  assert.equal(dayInfo(DIA_2026_27, "2026-12-26").type, "NO_SCHOOL");
  assert.equal(dayInfo(DIA_2026_27, "2026-12-26").name, null);
});

test("weekdays before the first day and after the last are no school", () => {
  assert.equal(dayInfo(DIA_2026_27, "2026-08-17").type, "NO_SCHOOL"); // Monday before
  assert.equal(dayInfo(DIA_2026_27, "2027-05-24").type, "NO_SCHOOL"); // Monday after
  // ...but an entry outside the year still shows: the teacher training days either side.
  assert.equal(dayInfo(DIA_2026_27, "2026-08-13").type, "SPECIAL_EVENT");
  assert.equal(dayInfo(DIA_2026_27, "2027-05-21").type, "SPECIAL_EVENT");
  assert.equal(dayInfo(DIA_2026_27, "2027-05-21").name, "Teacher training day");
  // Classes end on Thursday 20 May.
  assert.equal(dayInfo(DIA_2026_27, "2027-05-20").type, "CAMPUS");
});

test("the feast of the Immaculate Conception is a closure on a Tuesday", () => {
  const feast = dayInfo(DIA_2026_27, "2026-12-08");
  assert.equal(feast.type, "CLOSED");
  assert.equal(feast.name, "Feast of the Immaculate Conception");
  // ...and it does not stop the week from counting: the other days that week are lessons.
  assert.equal(feast.week, 15);
});

test("the narrower of two overlapping entries wins, and a closure beats an event", () => {
  const year: YearData = {
    firstDay: "2026-08-18",
    lastDay: "2027-05-20",
    campusWeekdays: [2, 4],
    entries: [
      { kind: "CLOSED", name: "Christmas Break", startDate: "2026-12-21", endDate: "2027-01-08" },
      { kind: "CLOSED", name: "Staff day", startDate: "2026-12-22", endDate: "2026-12-22" },
      { kind: "SPECIAL_EVENT", name: "Teacher training day", startDate: "2026-12-23", endDate: "2026-12-23" },
      { kind: "SPECIAL_EVENT", name: "Open house", startDate: "2026-10-17", endDate: "2026-10-17" }, // Sat
    ],
  };
  assert.equal(dayInfo(year, "2026-12-22").name, "Staff day");
  assert.equal(dayInfo(year, "2026-12-24").name, "Christmas Break");
  // A closure beats an event on the same day.
  assert.equal(dayInfo(year, "2026-12-23").type, "CLOSED");
  // An event on a weekend is still an event; a closure never is.
  assert.equal(dayInfo(year, "2026-10-17").type, "SPECIAL_EVENT");
});

test("no classes means a closure or a training day, and nothing else", () => {
  assert.equal(noClassesReason(DIA_2026_27, "2026-11-24"), "Thanksgiving Break");
  assert.equal(noClassesReason(DIA_2026_27, "2026-12-08"), "Feast of the Immaculate Conception");
  assert.equal(noClassesReason(DIA_2026_27, "2026-08-13"), "Teacher training day");
  assert.equal(noClassesReason(DIA_2026_27, "2027-05-21"), "Teacher training day");
  // An ordinary campus day, and a homeschool day: classes (or their work) go on.
  assert.equal(noClassesReason(DIA_2026_27, "2026-08-18"), null);
  assert.equal(noClassesReason(DIA_2026_27, "2026-08-19"), null);
  // Weekends and dates the calendar does not cover are not its business.
  assert.equal(noClassesReason(DIA_2026_27, "2026-12-26"), null);
  assert.equal(noClassesReason(DIA_2026_27, "2030-01-01"), null);
});

test("attendance is taken on campus days only", () => {
  // Campus days (Tuesday, Thursday): taken.
  assert.equal(noAttendanceReason(DIA_2026_27, "2026-08-18"), null);
  assert.equal(noAttendanceReason(DIA_2026_27, "2026-11-19"), null);
  // Homeschool days (Monday, Wednesday, Friday): not taken.
  assert.equal(noAttendanceReason(DIA_2026_27, "2026-08-19"), "Homeschool day");
  assert.equal(noAttendanceReason(DIA_2026_27, "2026-11-16"), "Homeschool day");
  assert.equal(noAttendanceReason(DIA_2026_27, "2026-11-20"), "Homeschool day");
  // Closures and training days keep their names; weekends inside the year are weekends.
  assert.equal(noAttendanceReason(DIA_2026_27, "2026-11-24"), "Thanksgiving Break");
  assert.equal(noAttendanceReason(DIA_2026_27, "2026-08-13"), "Teacher training day");
  assert.equal(noAttendanceReason(DIA_2026_27, "2026-12-26"), "Weekend");
  assert.equal(noAttendanceReason(DIA_2026_27, "2026-11-21"), "Weekend");
  // Outside the year, and a date no year covers: the calendar has no opinion.
  assert.equal(noAttendanceReason(DIA_2026_27, "2026-08-17"), null);
  assert.equal(noAttendanceReason(DIA_2026_27, "2026-08-15"), null);
  assert.equal(noAttendanceReason(DIA_2026_27, "2030-01-01"), null);
});

test("daysBetween lists each day in order, ends included", () => {
  const days = daysBetween(DIA_2026_27, "2026-08-17", "2026-08-21");
  assert.deepEqual(
    days.map((d) => [d.date, d.type]),
    [
      ["2026-08-17", "NO_SCHOOL"],
      ["2026-08-18", "CAMPUS"],
      ["2026-08-19", "HOMESCHOOL"],
      ["2026-08-20", "CAMPUS"],
      ["2026-08-21", "HOMESCHOOL"],
    ],
  );
});

test("day arithmetic is calendar arithmetic, across month ends and leap days", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(addDays("2027-03-01", -1), "2027-02-28");
  assert.equal(weekdayOf("2026-08-18"), 2); // Tuesday
});

test("a year is checked: order, length, and campus days", () => {
  const ok = { firstDay: "2026-08-18", lastDay: "2027-05-21", campusWeekdays: [2, 4] };
  assert.doesNotThrow(() => checkYear(ok));
  assert.throws(() => checkYear({ ...ok, lastDay: "2026-08-17" }), /end after it starts/);
  assert.throws(() => checkYear({ ...ok, lastDay: "2062-05-21" }), /longer than/);
  assert.throws(() => checkYear({ ...ok, firstDay: "2026-02-30" }), /YYYY-MM-DD/);
  assert.throws(() => checkYear({ ...ok, campusWeekdays: [] }), /at least one/);
  assert.throws(() => checkYear({ ...ok, campusWeekdays: [0] }), /Monday \(1\) to Friday \(5\)/);
  assert.throws(() => checkYear({ ...ok, campusWeekdays: [6] }), /Monday \(1\) to Friday \(5\)/);
});

test("campus days are sorted and de-duplicated", () => {
  assert.deepEqual(normalizeWeekdays([4, 2, 4]), [2, 4]);
});

test("an entry is checked: order, a name, and how far outside the year it reaches", () => {
  const year = { firstDay: "2026-08-18", lastDay: "2027-05-21" };
  const ok = { startDate: "2026-09-07", endDate: "2026-09-07", name: "Labor Day" };
  assert.doesNotThrow(() => checkEntry(year, ok));
  // An orientation the week before classes is fine.
  assert.doesNotThrow(() => checkEntry(year, { ...ok, startDate: "2026-08-13", endDate: "2026-08-13" }));
  assert.throws(() => checkEntry(year, { ...ok, endDate: "2026-09-06" }), /on or after/);
  assert.throws(() => checkEntry(year, { ...ok, name: "  " }), /name/);
  assert.throws(() => checkEntry(year, { ...ok, startDate: "2025-01-01", endDate: "2025-01-01" }), /too far/);
  assert.throws(() => checkEntry(year, { ...ok, startDate: "2028-01-01", endDate: "2028-01-01" }), /too far/);
});
