/* Writes the school's printed 2026-27 calendar, week by week, to planning/calendar-2026-27.json:
   which days are on campus, at home or closed, and each instructional week's number. It is what
   a person (or an assistant) needs to lay a plan against the year without the app running.

     npm run plan:calendar */

import { mkdirSync, writeFileSync } from "node:fs";
import { addDays, daysBetween, instructionalWeeks } from "../src/lib/calendar.js";
import { DIA_2026_27, DIA_2026_27_NAME } from "../src/lib/diaCalendar.js";

const year = DIA_2026_27;
const all = daysBetween(year, year.firstDay, year.lastDay);
const byDate = new Map(all.map((d) => [d.date, d]));
const weeks = [...instructionalWeeks(year).entries()].map(([start, week]) => {
  const monday = addDays(start, 1);
  return {
    week,
    monday,
    friday: addDays(monday, 4),
    days: [0, 1, 2, 3, 4].map((offset) => {
      const date = addDays(monday, offset);
      const info = byDate.get(date) ?? daysBetween(year, date, date)[0]!;
      return {
        date,
        weekday: offset + 1,
        type: info.type,
        ...(info.name ? { name: info.name } : {}),
      };
    }),
  };
});

const lessonDays = all.filter((d) => d.type === "CAMPUS" || d.type === "HOMESCHOOL").length;
const out = {
  school: "Duc in Altum Classical Academy",
  year: DIA_2026_27_NAME,
  firstDay: year.firstDay,
  lastDay: year.lastDay,
  campusWeekdays: year.campusWeekdays,
  campusWeekdaysMean: "1 = Monday ... 5 = Friday. The other weekdays are homeschool days.",
  semesters: [
    { name: "Fall Semester", startDate: "2026-08-18", endDate: "2026-12-18" },
    { name: "Spring Semester", startDate: "2027-01-11", endDate: year.lastDay },
  ],
  closuresAndEvents: year.entries,
  lessonDays,
  weeks,
  types: {
    CAMPUS: "On campus: the teacher meets the class (Tuesday and Thursday).",
    HOMESCHOOL: "At home: independent work (Monday, Wednesday and Friday).",
    CLOSED: "Closed: no lessons, never made up.",
    SPECIAL_EVENT: "Teacher training day: no classes and no attendance.",
    NO_SCHOOL: "Weekend, or outside the school year.",
  },
};
const dir = new URL("../../planning/", import.meta.url);
mkdirSync(dir, { recursive: true });
const path = new URL("calendar-2026-27.json", dir);
writeFileSync(path, JSON.stringify(out, null, 2) + "\n");
console.log(`Wrote ${weeks.length} weeks, ${lessonDays} lesson days to ${path.pathname.replace(/^\/([A-Za-z]:)/, "$1")}`);
