import { test } from "node:test";
import assert from "node:assert/strict";
import { PLAN_CATEGORIES, gradeItems, itemDay, reconcile, roleForCategory, showsFrom, withHidden, type ExistingAssignment } from "./planGradebook.js";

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
    { id: "a1", planKey: "work:w1", name: "Ch. 3 L1", assignedOn: "2026-09-11", dueOn: "2026-09-15", hidden: false, marks: 0 },
  ];
  let change = reconcile(desired, existing);
  assert.deepEqual(change.create.map((i) => i.key), ["work:w2"]);
  assert.deepEqual(change.update, []);

  // The plan moved the check and renamed the work.
  change = reconcile(
    [{ ...desired[0]!, name: "Chapter 3 Lesson 1", dueOn: "2026-09-16" }],
    existing,
  );
  assert.deepEqual(change.update, [{ id: "a1", name: "Chapter 3 Lesson 1", code: null, assignedOn: "2026-09-11", dueOn: "2026-09-16", hidden: false }]);
  assert.deepEqual(change.create, []);
});

test("work that leaves the plan is deleted if unmarked and kept, unlinked, if it holds marks", () => {
  const existing: ExistingAssignment[] = [
    { id: "a1", planKey: "work:gone", name: "Old", assignedOn: null, dueOn: null, hidden: false, marks: 0 },
    { id: "a2", planKey: "work:marked", name: "Marked", assignedOn: null, dueOn: null, hidden: false, marks: 7 },
    { id: "a3", planKey: "work:w1", name: "Ch. 3 L1", assignedOn: "2026-09-11", dueOn: "2026-09-15", hidden: false, marks: 3 },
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
    hidden: i.hidden ?? false,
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

/* A plan-made assignment is held back from families until the plan week that first shows it is published. */

test("an item is shown from the first day the plan gives it, assigned or due", () => {
  const [assigned, onlyDue, neither] = gradeItems({
    work: [
      { id: "a", title: "A", assignedOn: "2026-09-11", dueOn: "2026-09-15" },
      { id: "b", title: "B", assignedOn: null, dueOn: "2026-09-22" },
      { id: "c", title: "C", assignedOn: null, dueOn: null },
    ],
    tests: [],
  });
  assert.equal(showsFrom(assigned!), "2026-09-11");
  assert.equal(showsFrom(onlyDue!), "2026-09-22");
  assert.equal(neither, undefined); // work with no day is not an item at all
});

test("an item is hidden unless the week of its first day is published", () => {
  const items = gradeItems({
    work: [
      { id: "a", title: "Assigned in week 5", assignedOn: "2026-09-11", dueOn: "2026-09-15" },
      { id: "b", title: "Assigned in week 6", assignedOn: "2026-09-21", dueOn: "2026-09-22" },
    ],
    tests: [{ date: "2026-09-15", text: "Test Chapter 2" }],
  });
  // Week 5 is the Sunday 6 Sep to Saturday 12 Sep; Friday 11 September is in it, Tuesday the 15th is not.
  const published = new Set(["2026-09-06"]);
  const marked = withHidden(items, published);
  assert.deepEqual(marked.map((i) => [i.name, i.hidden]), [
    ["Assigned in week 5", false], // assigned Friday 11 September, in a published week, though due in an unpublished one
    ["Assigned in week 6", true],
    ["Test Chapter 2", true], // its own week (13 Sep) is not published
  ]);
  // Nothing published: everything is held back. Everything published: nothing is.
  assert.ok(withHidden(items, new Set()).every((i) => i.hidden));
  assert.ok(withHidden(items, new Set(["2026-09-06", "2026-09-13", "2026-09-20"])).every((i) => !i.hidden));
});

test("publishing or withdrawing a week updates the assignment, and nothing else", () => {
  const item = withHidden(gradeItems({ work: [work[0]!], tests: [] }), new Set())[0]!;
  const existing: ExistingAssignment[] = [
    { id: "a1", planKey: item.key, name: item.name, assignedOn: item.assignedOn, dueOn: item.dueOn, hidden: true, marks: 0 },
  ];
  // Still hidden: nothing to do.
  assert.deepEqual(reconcile([item], existing), { create: [], update: [], remove: [], unlink: [] });
  // The week is published: the same assignment is let out.
  const out = withHidden(gradeItems({ work: [work[0]!], tests: [] }), new Set(["2026-09-06"]))[0]!;
  assert.deepEqual(reconcile([out], existing).update, [
    { id: "a1", name: item.name, code: null, assignedOn: item.assignedOn, dueOn: item.dueOn, hidden: false },
  ]);
  // A new assignment starts hidden when its week is a draft.
  assert.equal(reconcile([item], []).create[0]!.hidden, true);
});

test("an assignment follows its work's ID, and a test keeps whatever ID it has", () => {
  const [item] = gradeItems({ work: [{ ...work[0]!, code: "2627_Geom_3.1" }], tests: [] });
  assert.equal(item!.code, "2627_Geom_3.1");
  const have = (code: string | null): ExistingAssignment[] => [
    { id: "a1", planKey: item!.key, name: item!.name, code, assignedOn: item!.assignedOn, dueOn: item!.dueOn, hidden: false, marks: 0 },
  ];
  // Same ID: nothing to do. No ID yet, or a changed one: the plan's wins.
  assert.deepEqual(reconcile([item!], have("2627_Geom_3.1")).update, []);
  assert.equal(reconcile([item!], have(null)).update[0]!.code, "2627_Geom_3.1");
  assert.equal(reconcile([item!], have("2627_Geom_old")).update[0]!.code, "2627_Geom_3.1");

  // A test has no ID from the plan, so the one it was given from its name is left alone.
  const [test] = gradeItems({ work: [], tests: [{ date: "2026-09-03", text: "Test Chapter 1" }] });
  const tested: ExistingAssignment[] = [
    { id: "t1", planKey: test!.key, name: test!.name, code: "2627_Geom_Test_Chapter_1", assignedOn: test!.assignedOn, dueOn: test!.dueOn, hidden: false, marks: 0 },
  ];
  assert.deepEqual(reconcile([test!], tested).update, []);
});
