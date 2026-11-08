import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ATTENDANCE_CODES,
  formatDay,
  parseDay,
  summarize,
  todayIn,
  wasOnCampus,
} from "./attendance.js";

test("the five codes are P, T, A, MDA and MDD", () => {
  assert.deepEqual(
    Object.values(ATTENDANCE_CODES).map((c) => c.code),
    ["P", "T", "A", "MDA", "MDD"],
  );
});

test("only a full absence means the student was not on campus", () => {
  assert.equal(wasOnCampus("ABSENT"), false);
  for (const s of ["PRESENT", "TARDY", "MIDDAY_ARRIVAL", "MIDDAY_DEPARTURE"] as const) {
    assert.equal(wasOnCampus(s), true, s);
  }
});

test("a day round-trips and bad dates are refused", () => {
  assert.equal(formatDay(parseDay("2026-11-07")), "2026-11-07");
  assert.throws(() => parseDay("11/07/2026"));
  assert.throws(() => parseDay("2026-02-30"));
  assert.throws(() => parseDay("2026-13-01"));
});

test("today is read on the school's clock, not UTC", () => {
  // 03:00 UTC on the 8th is still the evening of the 7th in Chicago.
  const at = new Date("2026-11-08T03:00:00Z");
  assert.equal(todayIn("America/Chicago", at), "2026-11-07");
  assert.equal(todayIn("UTC", at), "2026-11-08");
});

test("a summary counts each status", () => {
  const summary = summarize([
    { status: "PRESENT" },
    { status: "PRESENT" },
    { status: "TARDY" },
    { status: "ABSENT" },
  ]);
  assert.equal(summary.recorded, 4);
  assert.equal(summary.counts.PRESENT, 2);
  assert.equal(summary.counts.MIDDAY_ARRIVAL, 0);
});
