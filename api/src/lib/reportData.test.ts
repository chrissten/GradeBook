import { test } from "node:test";
import assert from "node:assert/strict";
import type { SpecialMarkRow } from "./reportData.js";
import { dayStamp, localHour, localWeekday } from "./clock.js";

// These modules read the environment (and open a database client) when imported;
// nothing here touches either, so give them placeholders instead of a real DB.
process.env.DATABASE_URL ??= "postgresql://unused:unused@localhost:1/unused";
process.env.JWT_SECRET ??= "x".repeat(40);
const { groupSpecialMarks } = await import("./reportData.js");
const { FOLLOW_UP_SLOTS, WEEKLY_REPORT_SLOT } = await import("./alerts.js");

const row = (over: Partial<SpecialMarkRow>): SpecialMarkRow => ({
  scoreId: "s",
  studentId: "st1",
  studentName: "Adams, Ann",
  classId: "c1",
  className: "Math",
  gradebookId: "g1",
  gradebookName: "Math Q1",
  teacherIds: ["t1"],
  teacherNames: ["Tess Teacher"],
  assignmentId: "a1",
  assignmentName: "Quiz",
  dueOn: null,
  code: "MWP",
  codeLabel: "Missing work",
  comment: null,
  markedOn: "2026-11-01T00:00:00Z",
  daysOutstanding: 3,
  ...over,
});

test("special marks group by class, student or teacher", () => {
  const rows = [
    row({ scoreId: "1" }),
    row({ scoreId: "2", studentId: "st2", studentName: "Baker, Bo", className: "Latin", gradebookId: "g2" }),
  ];
  assert.deepEqual(groupSpecialMarks(rows, "class").map((g) => g.label), ["Latin", "Math"]);
  assert.deepEqual(groupSpecialMarks(rows, "student").map((g) => g.label), ["Adams, Ann", "Baker, Bo"]);
  assert.equal(groupSpecialMarks(rows, "teacher").length, 1);
});

test("a class with two teachers appears under both, and one with none is still listed", () => {
  const two = row({ teacherIds: ["t1", "t2"], teacherNames: ["Tess Teacher", "Tom Teacher"] });
  assert.equal(groupSpecialMarks([two], "teacher").length, 2);
  const none = row({ teacherIds: [], teacherNames: [] });
  assert.equal(groupSpecialMarks([none], "teacher")[0].label, "No teacher assigned");
});

test("the school clock, not UTC, decides the weekday and hour", () => {
  // 17:30 UTC on Monday 9 November 2026 is 11:30 in Chicago (CST, UTC-6).
  const at = new Date("2026-11-09T17:30:00Z");
  assert.equal(localWeekday("America/Chicago", at), 1);
  assert.equal(localHour("America/Chicago", at), 11);
  assert.equal(dayStamp("America/Chicago", at), "2026-11-09");
  // ...and 18:00 UTC is noon there: the Monday follow-up slot.
  const noon = new Date("2026-11-09T18:00:00Z");
  assert.ok(
    FOLLOW_UP_SLOTS.some(
      (s) => s.weekday === localWeekday("America/Chicago", noon) && s.hour === localHour("America/Chicago", noon),
    ),
  );
});

test("the follow-up digest is Monday and Wednesday at noon; the weekly report Friday afternoon", () => {
  assert.deepEqual(FOLLOW_UP_SLOTS, [
    { weekday: 1, hour: 12 },
    { weekday: 3, hour: 12 },
  ]);
  assert.deepEqual(WEEKLY_REPORT_SLOT, { weekday: 5, hour: 16 });
});
