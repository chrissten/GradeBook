import { test } from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { weekdayOf, type DayType } from "./calendar.js";
import type { PlanDayView, PlanItemView } from "./planDb.js";
import type { PlanItemKind } from "./plans.js";
import { describeItem, dayTypeLabel, planFileName, planToDocx, planWeeks, weekRange } from "./planDocx.js";

/* Lines and weeks below are taken from the Geometry plan as loaded (weeks 6 and 12, and the
   Thanksgiving week), so the document is tested on what a teacher really has. */

let id = 0;
const line = (
  kind: PlanItemKind,
  text: string,
  extra: Partial<PlanItemView> = {},
): PlanItemView => ({
  id: `i${++id}`,
  kind,
  text,
  scope: null,
  notes: [],
  work: null,
  shown: null,
  count: null,
  warnings: [],
  ...extra,
});
const work = (kind: "WORK" | "CHECK" | "DUE", title: string, count: number | null, scope: string | null = null) =>
  line(kind, "", { work: { id: `w-${title}`, title }, scope, count, shown: scope });

const day = (
  date: string,
  type: DayType,
  items: PlanItemView[] = [],
  extra: Partial<PlanDayView> = {},
): PlanDayView => ({
  date,
  weekday: weekdayOf(date),
  type,
  name: null,
  week: null,
  noClass: null,
  items,
  ...extra,
});

/** Week 6: Mon 21 Sep to Fri 25 Sep. */
function week6(): PlanDayView[] {
  const w = { week: 6 };
  return [
    day("2026-09-20", "NO_SCHOOL"),
    day("2026-09-21", "HOMESCHOOL", [work("WORK", "Ch. 3 L3", 27, "1, 3, 5, 7, 9, 11, 13")], w),
    day(
      "2026-09-22",
      "CAMPUS",
      [
        line("ACTIVITY", "Memory work"),
        line("TOPIC", "Instruction Ch. 3 L4 & L5", { notes: ["Bring your textbook."] }),
        work("CHECK", "Ch. 3 L2", 36),
        work("CHECK", "Ch. 3 L3", 27),
      ],
      w,
    ),
    day(
      "2026-09-23",
      "HOMESCHOOL",
      [
        line("WRITE", "Update your running list of Definitions, Theorems, Postulates, and Constructions."),
        work("WORK", "Ch. 3 L5", 39, "1-39"),
      ],
      w,
    ),
    day("2026-09-24", "CAMPUS", [line("TOPIC", "Instruction Ch. 3 L6 & L7"), work("CHECK", "Ch. 3 L5", 39)], w),
    day("2026-09-25", "HOMESCHOOL", [work("WORK", "Ch. 3 L6", 48, "1-48")], w),
    day("2026-09-26", "NO_SCHOOL"),
  ];
}

/** Thanksgiving week: five closed days, so no week number and nothing to hand out. */
function thanksgiving(): PlanDayView[] {
  return ["2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28"].map((d) =>
    day(d, weekdayOf(d) === 0 || weekdayOf(d) === 6 ? "NO_SCHOOL" : "CLOSED", [], { name: "Thanksgiving Break" }),
  );
}

/** A week with lessons that nobody has planned yet (the spring semester, say). */
function unplanned(): PlanDayView[] {
  return ["2027-01-10", "2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15", "2027-01-16"].map((d) =>
    day(d, weekdayOf(d) === 0 || weekdayOf(d) === 6 ? "NO_SCHOOL" : weekdayOf(d) % 2 === 0 ? "CAMPUS" : "HOMESCHOOL", [], {
      week: 18,
    }),
  );
}

/** Week 12 has a Tuesday check with a Set III count kept as a note, and a Thanksgiving-style Friday closure. */
function week12(): PlanDayView[] {
  const w = { week: 12 };
  return [
    day("2026-11-08", "NO_SCHOOL"),
    day("2026-11-09", "HOMESCHOOL", [work("WORK", "Ch. 6 L2", 15, "1-3, 7-13, 26-30"), work("WORK", "Ch. 6 L2 Set III", null)], w),
    day(
      "2026-11-10",
      "CAMPUS",
      [line("TEST", "Test Chapter 5"), line("CHECK", "", { work: { id: "x", title: "Ch. 6 L2 Set III" }, notes: ["1 exercise"] })],
      w,
    ),
    day("2026-11-11", "HOMESCHOOL", [], w),
    day("2026-11-12", "CAMPUS", [], { ...w, noClass: "Final exams" }),
    day("2026-11-13", "CLOSED", [], { ...w, name: "Feast day" }),
    day("2026-11-14", "NO_SCHOOL"),
  ];
}

test("a week is handed out only when it has a lesson day and something planned", () => {
  const weeks = planWeeks([...week6(), ...thanksgiving(), ...unplanned(), ...week12()]);
  assert.deepEqual(
    weeks.map((w) => [w.start, w.week, w.days.length]),
    [
      ["2026-09-20", 6, 5],
      ["2026-11-08", 12, 5],
    ],
  );
  // Monday to Friday only; a weekend is never in a plan.
  assert.ok(weeks.every((w) => w.days.every((d) => d.weekday >= 1 && d.weekday <= 5)));
});

test("a week with one 'no class' day and nothing else still counts as planned", () => {
  const onlyNoClass = [day("2026-12-14", "HOMESCHOOL", [], { week: 16 }), day("2026-12-15", "CAMPUS", [], { week: 16, noClass: "Final exams" })];
  assert.equal(planWeeks(onlyNoClass).length, 1);
});

test("a line reads the way it does on the plan screen", () => {
  // Assigned work: the problems as typed, then the count.
  assert.deepEqual(describeItem(work("WORK", "Ch. 3 L3", 27, "1, 3, 5")), {
    label: "Complete",
    title: "Ch. 3 L3",
    scope: "1, 3, 5",
    size: "27 exercises",
    notes: [],
  });
  // A check takes its size from the work; it shows its own problems only when it has no count.
  assert.deepEqual(describeItem(work("CHECK", "Ch. 3 L2", 36)), {
    label: "Independent work check",
    title: "Ch. 3 L2",
    scope: null,
    size: "36 exercises",
    notes: [],
  });
  assert.equal(describeItem(work("CHECK", "Ch. 1 Algebra Review", null, "Every odd")).scope, "Every odd");
  assert.equal(describeItem(work("CHECK", "Ch. 4 L4 Set III", 1)).size, "1 exercise");
  assert.equal(describeItem(line("TOPIC", "Instruction Ch. 3 L6 & L7")).label, "Class");
  assert.equal(describeItem(line("REVIEW", "Chapter 3 notes")).label, "Review / study");
});

test("the day headings say what kind of day it is", () => {
  assert.equal(dayTypeLabel({ type: "CAMPUS", name: null }), "On campus");
  assert.equal(dayTypeLabel({ type: "HOMESCHOOL", name: null }), "At home");
  assert.equal(dayTypeLabel({ type: "CLOSED", name: "Thanksgiving Break" }), "Closed: Thanksgiving Break");
  assert.equal(dayTypeLabel({ type: "SPECIAL_EVENT", name: null }), "Teacher training day");
});

test("week ranges and file names", () => {
  assert.equal(weekRange("2026-09-21", "2026-09-25"), "Sep 21 – 25, 2026");
  assert.equal(weekRange("2026-09-28", "2026-10-02"), "Sep 28 – Oct 2, 2026");
  assert.equal(planFileName("Math with Confidence", "2026-09-21", "2026-09-25"), "Math-with-Confidence-lesson-plan-2026-09-21-to-2026-09-25.docx");
  assert.equal(planFileName("???", "2026-09-21", "2026-09-25"), "Class-lesson-plan-2026-09-21-to-2026-09-25.docx");
});

async function read(buffer: Buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const text = (name: string) => zip.file(name)!.async("string");
  const files = Object.keys(zip.files);
  return {
    files,
    document: await text("word/document.xml"),
    footer: await text(files.find((f) => /^word\/footer\d*\.xml$/.test(f))!),
    header: await text(files.find((f) => /^word\/header\d*\.xml$/.test(f))!),
  };
}

/// The words in an XML part, with the tags taken out and the entities read back.
const words = (xml: string) =>
  xml
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

test("the document is landscape, one week to a page, and says what the plan says", async () => {
  const { buffer, weeks } = await planToDocx({
    schoolName: "Duc in Altum",
    className: "Geometry",
    teachers: ["Chris Stehno"],
    asOf: "2026-11-24",
    days: [...week6(), ...thanksgiving(), ...week12()],
  });
  assert.equal(weeks, 2);
  const { document, footer, header } = await read(buffer);
  const body = words(document);

  // Landscape Letter, with a page break before the second week only.
  assert.match(document, /<w:pgSz[^>]*w:w="15840"[^>]*w:h="12240"[^>]*w:orient="landscape"/);
  assert.equal(document.match(/<w:pageBreakBefore/g)?.length, 1);

  assert.match(body, /Geometry — Week 6/);
  assert.match(body, /Geometry — Week 12/);
  assert.match(body, /Sep 21 – 25, 2026 · Teacher: Chris Stehno/);
  assert.doesNotMatch(body, /Thanksgiving/, "a week of closures is left out");

  // Every day heading, with whether it is on campus or at home.
  for (const heading of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]) assert.match(body, new RegExp(heading));
  assert.match(body, /On campus/);
  assert.match(body, /At home/);
  assert.match(body, /Closed: Feast day/);

  // Lines: label, title, problems, count, notes.
  assert.match(body, /Complete: Ch\. 3 L3 — 1, 3, 5, 7, 9, 11, 13 \(27 exercises\)/);
  assert.match(body, /Independent work check: Ch\. 3 L2 \(36 exercises\)/);
  assert.match(body, /Class: Instruction Ch\. 3 L4 & L5/);
  assert.match(body, /Bring your textbook\./);
  assert.match(body, /Write: Update your running list of Definitions, Theorems, Postulates, and Constructions\./);
  assert.match(body, /Independent work check: Ch\. 6 L2 Set III/);
  assert.match(body, /1 exercise/);
  assert.match(body, /No class: Final exams/);

  // The warnings a teacher sees while editing are not for families.
  assert.doesNotMatch(body, /Check the problem list/);

  // Who made it and when it was true.
  assert.match(words(header), /Duc in Altum/);
  assert.match(words(footer), /Lesson plan as of Nov 24, 2026/);
  assert.match(footer, /PAGE/);
  assert.match(footer, /NUMPAGES/);
});

test("a day's lines come out in the order they were planned", async () => {
  const { buffer } = await planToDocx({ schoolName: "S", className: "Geometry", teachers: [], asOf: "2026-11-24", days: week6() });
  const body = words((await read(buffer)).document);
  const order = ["Memory work", "Instruction Ch. 3 L4 & L5", "Ch. 3 L2", "Ch. 3 L3 (27 exercises)"].map((s) => body.indexOf(s));
  assert.ok(order.every((n) => n >= 0), "all found");
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.doesNotMatch(body, /Teachers?:/, "no teacher line when the class has none");
});

test("two teachers are both named", async () => {
  const { buffer } = await planToDocx({
    schoolName: "S",
    className: "Geometry",
    teachers: ["A One", "B Two"],
    asOf: "2026-11-24",
    days: week6(),
  });
  assert.match(words((await read(buffer)).document), /Teachers: A One, B Two/);
});

test("a range with nothing planned in it is refused, not handed out empty", async () => {
  await assert.rejects(
    planToDocx({ schoolName: "S", className: "Geometry", teachers: [], asOf: "2026-11-24", days: [...thanksgiving(), ...unplanned()] }),
    /Nothing is planned/,
  );
});

test("text from a plan cannot break the document", async () => {
  const days = [day("2026-09-22", "CAMPUS", [line("TOPIC", `Tom & Jerry <b>"quoted"</b> & more`)], { week: 6 })];
  const { buffer } = await planToDocx({ schoolName: "S & S", className: "A <B>", teachers: [], asOf: "2026-11-24", days });
  const { document } = await read(buffer);
  // The words come back as written, and nothing in them became markup.
  assert.match(words(document), /Class: Tom & Jerry <b>"quoted"<\/b> & more/);
  assert.match(words(document), /A <B> — Week 6/);
  assert.doesNotMatch(document, /<b>"?quoted|<B>/);
  assert.match(document, /Tom &amp; Jerry &lt;b&gt;/);
});

test("a single day reads as one date, not a range", () => {
  assert.equal(weekRange("2026-09-22", "2026-09-22"), "Sep 22, 2026");
});
