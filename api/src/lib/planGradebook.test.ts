import { test } from "node:test";
import assert from "node:assert/strict";
import { PLAN_CATEGORIES, gradeItems, itemDay, reconcile, roleForCategory, type ExistingAssignment } from "./planGradebook.js";

/* Test names are the ones in the school's own plans (Physics, Algebra 2, Geometry). */

const work = [
  { id: "w1", title: "Ch. 3 L1", assignedOn: "2026-09-11", dueOn: "2026-09-15" },
  { id: "w2", title: "Ch. 3 L7", assignedOn: "2026-10-05", dueOn: null }, // assigned, never checked
  { id: "w3", title: "Never planned", assignedOn: null, dueOn: null },
];

test("each piece of homework that is on a day becomes an item, homework in the gradebook", () => {
  const items = gradeItems({ work, tests: [] });
  assert.deepEqual(items.map((i) => i.key), ["work:w1", "work:w2"]);
  assert.equal(items[0]!.name, "Ch. 3 L1");
  assert.equal(items[0]!.role, "HOMEWORK");
  assert.equal(items[0]!.dueOn, "2026-09-15");
  // Work with no due day is dated by when it was assigned, so a term can be chosen for it.
  assert.equal(itemDay(items[1]!), "2026-10-05");
  assert.equal(itemDay(items[0]!), "2026-09-15");
});

test("tests come in as tests, and the semester final as the final", () => {
  const items = gradeItems({
    work: [],
    tests: [
      { date: "2026-09-03", text: "Test Chapter 1" },
      { date: "2026-12-15", text: "Fall Semester Final" },
      { date: "2026-12-17", text: "Fall Semester Physics Final" },
    ],
  });
  assert.deepEqual(items.map((i) => [i.name, i.role]), [
    ["Test Chapter 1", "TEST"],
    ["Fall Semester Final", "FINAL"],
    ["Fall Semester Physics Final", "FINAL"],
  ]);
  assert.equal(items[0]!.dueOn, "2026-09-03");
  assert.equal(items[0]!.assignedOn, "2026-09-03");
});

test("a study session before a test is not graded, and a two-day test is one assignment", () => {
  // Algebra 2, weeks 15 and 16.
  const items = gradeItems({
    work: [],
    tests: [
      { date: "2026-12-10", text: "Fall Semester Final Preparation A" },
      { date: "2026-12-14", text: "Fall Semester Final Preparation B" },
      { date: "2026-12-15", text: "Fall Semester Finals" },
      { date: "2026-12-17", text: "Fall  Semester   Finals" },
      { date: "2026-10-27", text: "Chapter 2 Test" },
    ],
  });
  assert.deepEqual(items.map((i) => i.name), ["Chapter 2 Test", "Fall Semester Finals"]);
  assert.equal(items[1]!.dueOn, "2026-12-15"); // the first day
  assert.equal(items[1]!.role, "FINAL");
});

test("a new plan-made assignment is created, an unchanged one left alone, a changed one updated", () => {
  const desired = gradeItems({ work, tests: [] });
  const existing: ExistingAssignment[] = [
    { id: "a1", planKey: "work:w1", name: "Ch. 3 L1", assignedOn: "2026-09-11", dueOn: "2026-09-15", marks: 0 },
  ];
  let change = reconcile(desired, existing);
  assert.deepEqual(change.create.map((i) => i.key), ["work:w2"]);
  assert.deepEqual(change.update, []);

  // The plan moved the check and renamed the work.
  change = reconcile(
    [{ ...desired[0]!, name: "Chapter 3 Lesson 1", dueOn: "2026-09-16" }],
    existing,
  );
  assert.deepEqual(change.update, [{ id: "a1", name: "Chapter 3 Lesson 1", assignedOn: "2026-09-11", dueOn: "2026-09-16" }]);
  assert.deepEqual(change.create, []);
});

test("work that leaves the plan is deleted if unmarked and kept, unlinked, if it holds marks", () => {
  const existing: ExistingAssignment[] = [
    { id: "a1", planKey: "work:gone", name: "Old", assignedOn: null, dueOn: null, marks: 0 },
    { id: "a2", planKey: "work:marked", name: "Marked", assignedOn: null, dueOn: null, marks: 7 },
    { id: "a3", planKey: "work:w1", name: "Ch. 3 L1", assignedOn: "2026-09-11", dueOn: "2026-09-15", marks: 3 },
  ];
  const change = reconcile(gradeItems({ work: [work[0]!], tests: [] }), existing);
  assert.deepEqual(change.remove, ["a1"]);
  assert.deepEqual(change.unlink, ["a2"]);
  assert.deepEqual(change.update, []);
});

test("running it twice changes nothing the second time", () => {
  const desired = gradeItems({ work, tests: [{ date: "2026-09-03", text: "Test Chapter 1" }] });
  const first = reconcile(desired, []);
  const made: ExistingAssignment[] = first.create.map((i, n) => ({
    id: `a${n}`,
    planKey: i.key,
    name: i.name,
    assignedOn: i.assignedOn,
    dueOn: i.dueOn,
    marks: 0,
  }));
  assert.deepEqual(reconcile(desired, made), { create: [], update: [], remove: [], unlink: [] });
});

test("categories are matched to what feeds them by name", () => {
  assert.equal(roleForCategory("Homework"), "HOMEWORK");
  assert.equal(roleForCategory("Classwork"), "HOMEWORK");
  assert.equal(roleForCategory("Tests"), "TEST");
  assert.equal(roleForCategory("Tests & Quizzes"), "TEST");
  assert.equal(roleForCategory("Quizzes/Projects"), "TEST");
  assert.equal(roleForCategory("Semester Final"), "FINAL");
  assert.equal(roleForCategory("Final Exam"), "FINAL");
  assert.equal(roleForCategory("Participation"), null);
  assert.equal(roleForCategory("Class Participation"), null);
});

test("the starting categories are the school's split and add up to a hundred", () => {
  assert.equal(PLAN_CATEGORIES.reduce((sum, c) => sum + c.weight, 0), 100);
  assert.deepEqual(
    PLAN_CATEGORIES.map((c) => [c.name, c.weight, c.planRole]),
    [
      ["Homework", 20, "HOMEWORK"],
      ["Tests & Quizzes", 60, "TEST"],
      ["Class Participation", 10, null],
      ["Semester Final", 10, "FINAL"],
    ],
  );
});
