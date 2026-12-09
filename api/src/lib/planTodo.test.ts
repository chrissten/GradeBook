import { test } from "node:test";
import assert from "node:assert/strict";
import { familyMark, todoStatus, type WorkRecord } from "./planTodo.js";

// The status a To do item shows, from the gradebook assignment the plan made and the child's hand-ins.

const due = { kind: "DUE" as const, date: "2026-12-08", planKey: "work:w1" };
const record = (over: Partial<WorkRecord> = {}): WorkRecord => ({
  gradebookId: "gb1",
  pointsPossible: 10,
  gradesPublished: true,
  score: null,
  handedInAt: null,
  ...over,
});
const code = (label: string, treatment: "ZERO" | "EXCLUDED" | "PENDING") => ({ code: label.slice(0, 1), label, treatment });

test("a published mark is GRADED, with the mark and the gradebook to open", () => {
  const status = todoStatus(due, [record({ score: { points: 9, isLate: false, code: null } })], "2026-12-10");
  assert.deepEqual(status, { state: "GRADED", mark: "9/10", gradebookId: "gb1", handedInAt: null });
});

test("late work reads late; a code alone reads as its label", () => {
  assert.equal(familyMark(record({ score: { points: 9, isLate: true, code: null } })), "9/10 late");
  assert.equal(familyMark(record({ score: { points: null, isLate: false, code: code("Excused", "EXCLUDED") } })), "Excused");
  assert.equal(familyMark(record({ score: { points: null, isLate: false, code: null } })), null, "an empty score row is no mark");
});

test("a zero-counting code with no points is MISSING, not GRADED", () => {
  const status = todoStatus(due, [record({ score: { points: null, isLate: false, code: code("Missing", "ZERO") } })], "2026-12-10");
  assert.equal(status?.state, "MISSING");
  assert.equal(status?.mark, "Missing");
});

test("handed in and not marked is HANDED_IN, whatever the day", () => {
  const at = new Date("2026-12-07T15:00:00Z");
  for (const today of ["2026-12-01", "2026-12-10"]) {
    assert.deepEqual(todoStatus(due, [record({ handedInAt: at })], today), {
      state: "HANDED_IN",
      mark: null,
      gradebookId: null,
      handedInAt: at.toISOString(),
    });
  }
});

test("a mark in an unpublished gradebook is never shown, nor called NOT_IN", () => {
  const hidden = [record({ gradesPublished: false, score: { points: 3, isLate: false, code: null } })];
  const status = todoStatus(due, hidden, "2026-12-10");
  assert.equal(status?.state, "HANDED_IN");
  assert.equal(status?.mark, null);
});

test("NOT_IN only once the day has passed, and never for a test", () => {
  assert.equal(todoStatus(due, [record()], "2026-12-08"), null, "due today: not late yet");
  assert.equal(todoStatus(due, [record()], "2026-12-09")?.state, "NOT_IN");
  assert.equal(todoStatus({ ...due, kind: "TEST", planKey: "test:chapter 3 test" }, [record()], "2026-12-09"), null);
});

test("no gradebook assignment behind the item, no status", () => {
  assert.equal(todoStatus(due, [], "2026-12-09"), null);
  assert.equal(todoStatus({ ...due, kind: "READ", planKey: null }, [record()], "2026-12-09"), null);
});
