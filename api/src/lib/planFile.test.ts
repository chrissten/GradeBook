import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { daysBetween } from "./calendar.js";
import { DIA_2026_27 } from "./diaCalendar.js";
import type { PlanDayView } from "./planDb.js";
import { buildPlanFile, checkPlanFile, parsePlanFile } from "./planFile.js";

const calendar = daysBetween(DIA_2026_27, DIA_2026_27.firstDay, DIA_2026_27.lastDay);
const check = (input: unknown) => {
  const parsed = parsePlanFile(input);
  assert.ok(parsed.file, parsed.errors.join("; "));
  return checkPlanFile(parsed.file, calendar);
};

test("a file the extractors wrote, with weeks and bookkeeping, is accepted", () => {
  // The shape scripts/plans/extract_plan.py has always written (Algebra 2 names its days by week).
  const parsed = parsePlanFile({
    layout: "algebra",
    source: "Math - Algebra 2 Lesson Plan.docx",
    days: [
      {
        week: 7,
        weekday: 1,
        noClass: null,
        items: [
          { kind: "WORK", work: "Lesson 2.6 Exercises", scope: "1, 3, 5", notes: [] },
          { kind: "READ", text: "Preview Chapter 2 Summary", scope: null, notes: [] },
          { kind: "CHECK", work: "Lesson 2.6 Exercises", scope: null, notes: [], _expected: 3, _matched: true },
        ],
      },
    ],
  });
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.file?.days.length, 1);
});

test("a file that is not a plan says what is wrong in plain words", () => {
  const bad = parsePlanFile({
    days: [
      { date: "9/21/2026", items: [] },
      { week: 3, items: [] },
      { date: "2026-09-22", items: [{ kind: "HOMEWORK", text: "x" }] },
      { date: "2026-09-23", items: [{ kind: "READ", txt: "typo" }] },
    ],
  });
  assert.equal(bad.file, null);
  const text = bad.errors.join("\n");
  assert.match(text, /day 1.*YYYY-MM-DD/);
  assert.match(text, /day 2.*a `date`, or a `week` and a `weekday`/);
  assert.match(text, /day 3, line 1.*kind/);
  assert.match(text, /day 4, line 1.*Unrecognized key/);
  assert.equal(parsePlanFile({}).file, null); // no days
  assert.equal(parsePlanFile("a string").file, null);
  assert.equal(parsePlanFile({ days: [], format: "other" }).file, null);
});

test("a week and weekday become the date the calendar says, and a closure is left out with its reason", () => {
  const report = check({
    days: [
      { week: 1, weekday: 2, items: [{ kind: "TOPIC", text: "Welcome" }] }, // Tue 18 Aug
      { date: "2026-11-24", items: [{ kind: "TOPIC", text: "Thanksgiving week" }] },
      { date: "2026-12-08", items: [{ kind: "TOPIC", text: "Immaculate Conception" }] },
      { date: "2026-08-22", items: [{ kind: "TOPIC", text: "A Saturday" }] },
      { date: "2025-05-01", items: [{ kind: "TOPIC", text: "Last year" }] },
      { week: 99, weekday: 1, items: [{ kind: "TOPIC", text: "No such week" }] },
    ],
  });
  assert.deepEqual(report.days.map((d) => d.date), ["2026-08-18"]);
  assert.equal(report.skipped.length, 5);
  assert.match(report.skipped.join("\n"), /2026-11-24: There are no lessons on 2026-11-24 \(Thanksgiving Break\)/);
  assert.match(report.skipped.join("\n"), /2026-12-08: There are no lessons.*Immaculate Conception/);
  assert.match(report.skipped.join("\n"), /2026-08-22: 2026-08-22 is not a school day/);
  assert.match(report.skipped.join("\n"), /2025-05-01: outside the school year/);
  assert.match(report.skipped.join("\n"), /week 99, weekday 1: no such lesson day/);
});

test("a day listed twice, and a line with nothing in it, are skipped and said so", () => {
  const report = check({
    days: [
      { date: "2026-09-22", items: [{ kind: "TOPIC", text: "First" }] },
      { week: 6, weekday: 2, items: [{ kind: "TOPIC", text: "Second, same day" }] }, // Tue 22 Sep, if week 6
      { date: "2026-09-24", items: [{ kind: "READ", text: "   " }] },
      { date: "2026-09-29", items: [{ kind: "WORK", scope: "1-5" }] },
    ],
  });
  assert.equal(report.days.filter((d) => d.date === "2026-09-22").length, 1);
  assert.match(report.skipped.join("\n"), /2026-09-24: Line 1 needs some text/);
});

test("the count the source document wrote is checked against the work", () => {
  const report = check({
    days: [
      { date: "2026-09-18", items: [{ kind: "WORK", work: "Ch. 3 L2", scope: "1-31, 42-45, 48" }] },
      {
        date: "2026-09-22",
        items: [
          { kind: "CHECK", work: "Ch. 3 L2", _expected: 36 },
          { kind: "CHECK", work: "Ch. 3 L2", _expected: 30 },
        ],
      },
    ],
  });
  assert.equal(report.mismatches.length, 1);
  assert.match(report.mismatches[0]!, /2026-09-22 CHECK "Ch. 3 L2": the document says 30, the plan adds up to 36/);
});

test("odd ranges and repeated numbers are understood, and repeats are one line, not thirty", () => {
  const report = check({
    days: [
      {
        date: "2026-09-18",
        items: [
          { kind: "WORK", work: "Sets", scope: "3-37 odds, 39, 41, 45" },
          { kind: "WORK", work: "Two sets", scope: "1-35, 1-61" },
        ],
      },
    ],
  });
  // "3-37 odds, 39, 41, 45" is fine; two sets numbered from 1 repeat 1-35, said once.
  assert.deepEqual(report.warnings, ["2026-09-18 Two sets: 1–35 are listed twice"]);
});

test("things that are ignored, and work that is never assigned or never checked, are pointed out", () => {
  const report = check({
    days: [
      {
        date: "2026-09-18",
        items: [
          { kind: "WORK", work: "Assigned, never checked", scope: "1-5" },
          { kind: "WORK", work: "Both", scope: "1-5", text: "stray text" },
          { kind: "READ", text: "Read this", work: "stray work", scope: "1-5" },
        ],
      },
      { date: "2026-09-22", items: [{ kind: "CHECK", work: "Both" }, { kind: "DUE", work: "Never assigned here" }] },
    ],
  });
  const warnings = report.warnings.join("\n");
  assert.match(warnings, /a WORK line has `text`, which is ignored/);
  assert.match(warnings, /a READ line has `work`, which is ignored/);
  assert.match(warnings, /a READ line has `scope`, which is ignored/);
  assert.deepEqual(report.observations, [
    '"Assigned, never checked" is assigned but never checked or due, so it has no due day',
    '"Never assigned here" is checked or due but never assigned in this file (fine if an earlier plan assigned it)',
  ]);
});

test("a plan written out as a file reads back in and says the same thing", () => {
  const days: PlanDayView[] = [
    {
      date: "2026-09-21", weekday: 1, type: "HOMESCHOOL", name: null, week: 6, noClass: null,
      items: [
        { id: "1", kind: "WRITE", text: "Update your running list", scope: null, notes: [], work: null, shown: null, count: null, warnings: [] },
        { id: "2", kind: "WORK", text: "", scope: "1-5", notes: ["Check your answers"], work: { id: "w", title: "Ch. 3 L1" }, shown: "1-5", count: 5, warnings: [] },
      ],
    },
    { date: "2026-09-22", weekday: 2, type: "CAMPUS", name: null, week: 6, noClass: null, items: [
      { id: "3", kind: "CHECK", text: "", scope: null, notes: [], work: { id: "w", title: "Ch. 3 L1" }, shown: "1–5", count: 5, warnings: [] },
    ] },
    { date: "2026-09-23", weekday: 3, type: "HOMESCHOOL", name: null, week: 6, noClass: null, items: [] }, // nothing planned: left out
    { date: "2026-09-26", weekday: 6, type: "NO_SCHOOL", name: null, week: null, noClass: null, items: [] },
    { date: "2026-11-24", weekday: 2, type: "CLOSED", name: "Thanksgiving Break", week: null, noClass: null, items: [] },
  ];
  const file = buildPlanFile(days, { className: "Geometry", teacher: "Chris Stehno", schoolYear: "2026-2027" });
  assert.equal(file.format, "dia-lesson-plan");
  assert.equal(file.version, 1);
  assert.equal(file.days.length, 2);
  assert.deepEqual(file.days[0], {
    date: "2026-09-21", week: 6, weekday: 1, noClass: null,
    items: [
      { kind: "WRITE", text: "Update your running list", notes: [] },
      { kind: "WORK", work: "Ch. 3 L1", scope: "1-5", notes: ["Check your answers"] },
    ],
  });

  // Through text and back, as it would travel.
  const report = check(JSON.parse(JSON.stringify(file)));
  assert.equal(report.days.length, 2);
  assert.equal(report.lines, 3);
  assert.deepEqual(report.skipped, []);
  assert.deepEqual(report.days[1]!.items.map((i) => [i.kind, i.work]), [["CHECK", "Ch. 3 L1"]]);
});

/* The three fall plans, as the app exports them, are kept as examples; they must stay loadable. */
for (const [name, days] of [["algebra-ii", 49], ["physics", 49], ["geometry", 77]] as const) {
  test(`the ${name} example plan is a valid file that fills ${days} lesson days`, () => {
    const path = new URL(`../../../planning/examples/${name}.fall.plan.json`, import.meta.url);
    const report = check(JSON.parse(readFileSync(path, "utf8")));
    assert.equal(report.days.length, days);
    assert.deepEqual(report.skipped, []);
    assert.deepEqual(report.mismatches, []);
  });
}
