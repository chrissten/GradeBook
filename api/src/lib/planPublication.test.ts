import { test } from "node:test";
import assert from "node:assert/strict";
import type { PlanDayView } from "./planDb.js";
import { forFamilies, weekStartsIn, withPublication } from "./planPublication.js";

const line = (text: string) => ({
  id: text, kind: "TOPIC" as const, text, scope: null, notes: [], work: null, shown: null, count: null, warnings: [],
});
const day = (date: string, weekday: number, week: number | null, items: string[], noClass: string | null = null): PlanDayView => ({
  date, weekday, type: weekday === 2 || weekday === 4 ? "CAMPUS" : "HOMESCHOOL", name: null, week, noClass, items: items.map(line),
});

// Monday 14 and Tuesday 15 September are in the week that starts Sunday 13; the 21st in the next.
const days = [
  day("2026-09-14", 1, 5, ["Read chapter 3"]),
  day("2026-09-15", 2, 5, ["Test chapter 2"], "Assembly"),
  day("2026-09-21", 1, 6, ["Read chapter 4"]),
];

test("weeks are counted from their Sunday, and a range touches every week it overlaps", () => {
  assert.deepEqual(weekStartsIn("2026-09-14", "2026-09-14"), ["2026-09-13"]);
  assert.deepEqual(weekStartsIn("2026-09-14", "2026-09-26"), ["2026-09-13", "2026-09-20"]);
  assert.deepEqual(weekStartsIn("2026-09-13", "2026-09-20"), ["2026-09-13", "2026-09-20"]); // a Sunday and the next
  assert.deepEqual(weekStartsIn("2026-09-18", "2026-09-22"), ["2026-09-13", "2026-09-20"]); // across a weekend
});

test("one publish call cannot reach across more than a year of weeks", () => {
  assert.equal(weekStartsIn("2026-08-16", "2027-08-01").length, 51);
  assert.throws(() => weekStartsIn("2026-01-01", "2028-01-01"), /at most 60 weeks/);
});

test("each day says whether its week is published", () => {
  const marked = withPublication(days, new Set(["2026-09-13"]));
  assert.deepEqual(marked.map((d) => d.published), [true, true, false]);
  assert.deepEqual(withPublication(days, new Set()).map((d) => d.published), [false, false, false]);
});

test("a family sees a published week whole, and a draft week with its calendar but nothing in it", () => {
  const seen = forFamilies(withPublication(days, new Set(["2026-09-13"])));
  // The published week is exactly as planned, reason for no class included.
  assert.equal(seen[0]!.items.length, 1);
  assert.equal(seen[1]!.noClass, "Assembly");
  // The draft week keeps what the calendar says and loses every line.
  assert.equal(seen[2]!.date, "2026-09-21");
  assert.equal(seen[2]!.type, "HOMESCHOOL");
  assert.deepEqual(seen[2]!.items, []);
  assert.equal(seen[2]!.published, false);
});

test("hiding a draft does not change the plan it was made from", () => {
  const marked = withPublication(days, new Set());
  forFamilies(marked);
  assert.equal(marked[0]!.items.length, 1);
  assert.equal(marked[1]!.noClass, "Assembly");
});
