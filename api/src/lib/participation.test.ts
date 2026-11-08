import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_COMMENTS, PARTICIPATION_LEVELS, POINTS_POSSIBLE, dayName, parseDay } from "./participation.js";

test("a day is read as that calendar day at midnight UTC", () => {
  assert.equal(parseDay("2026-11-09")?.toISOString(), "2026-11-09T00:00:00.000Z");
});

test("anything that is not a real calendar day is refused", () => {
  for (const bad of ["", "2026-11-31", "2026-13-01", "11/09/2026", "2026-1-9", "tomorrow"]) {
    assert.equal(parseDay(bad), null, bad);
  }
  assert.ok(parseDay("2028-02-29"), "a leap day is real");
  assert.equal(parseDay("2027-02-29"), null);
});

test("the day's assignment is named for the weekday and date, wherever the server runs", () => {
  assert.equal(dayName(parseDay("2026-11-09")!), "Participation · Mon Nov 9");
  assert.equal(dayName(parseDay("2026-12-25")!), "Participation · Fri Dec 25");
});

test("the five taps run from the top of the scale to zero", () => {
  assert.deepEqual(
    PARTICIPATION_LEVELS.map((l) => l.points),
    [4, 3, 2, 1, 0],
  );
  assert.equal(Math.max(...PARTICIPATION_LEVELS.map((l) => l.points)), POINTS_POSSIBLE);
});

test("the starting remarks include the three the school asked for", () => {
  for (const wanted of ["Great participation", "Not engaged in the task", "Student was sleeping in class"]) {
    assert.ok(DEFAULT_COMMENTS.includes(wanted), wanted);
  }
});
