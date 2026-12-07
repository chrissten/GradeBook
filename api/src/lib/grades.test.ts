import test from "node:test";
import assert from "node:assert/strict";
import { calculateStudentGrade, letterFor, markPenalty, weightWarning } from "./grades.js";
import type { AssignmentInput, CategoryInput, ScoreInput } from "./grades.js";

/* The grade engine is the one piece of this system nobody can eyeball for
   correctness — a wrong average looks exactly like a right one. These are the
   cases the design actually turns on: what absent does that missing does not,
   what pending does to an average, and the fact that nothing is capped at 100. */

const categories: CategoryInput[] = [
  { id: "hw", name: "Homework", weight: 20, dropLowest: 0 },
  { id: "test", name: "Tests", weight: 80, dropLowest: 0 },
];

const bands = [
  { letter: "A", minPercent: 93 },
  { letter: "B", minPercent: 83 },
  { letter: "F", minPercent: 0 },
];

const assignment = (
  id: string,
  categoryId: string,
  pointsPossible: number,
  extra = false,
): AssignmentInput => ({
  id,
  categoryId,
  pointsPossible,
  weight: 1,
  isExtraCredit: extra,
  status: "PUBLISHED",
  dueOn: new Date("2026-09-01"),
});

const points = (assignmentId: string, value: number): ScoreInput => ({
  assignmentId,
  points: value,
  treatment: null,
  penaltyPercent: null,
});

const coded = (assignmentId: string, treatment: ScoreInput["treatment"]): ScoreInput => ({
  assignmentId,
  points: null,
  treatment,
  penaltyPercent: null,
});

const grade = (assignments: AssignmentInput[], scores: ScoreInput[], cats = categories) =>
  calculateStudentGrade({
    mode: "WEIGHTED_CATEGORIES",
    categories: cats,
    assignments,
    scores,
    bands,
    now: new Date("2026-09-18"),
  });

const onlyHomework: CategoryInput[] = [{ id: "hw", name: "Homework", weight: 100, dropLowest: 0 }];

test("category weights decide the final grade", () => {
  const result = grade(
    [assignment("a", "hw", 10), assignment("b", "test", 100)],
    [points("a", 8), points("b", 90)],
  );
  // 80% of the homework at 20%, 90% of the tests at 80%.
  assert.equal(result.percent, 88);
  assert.equal(result.letter, "B");
});

test("missing counts as a zero, absent leaves the average alone", () => {
  const work = [assignment("a", "hw", 10), assignment("b", "hw", 10)];

  const withMissing = grade(work, [points("a", 10), coded("b", "ZERO")], onlyHomework);
  assert.equal(withMissing.percent, 50);
  assert.equal(withMissing.missing, 1);

  const withAbsence = grade(work, [points("a", 10), coded("b", "EXCLUDED")], onlyHomework);
  assert.equal(withAbsence.percent, 100);
  assert.equal(withAbsence.missing, 0);
});

test("pending stays out of the average and is counted for the queue", () => {
  const result = grade(
    [assignment("a", "hw", 10), assignment("b", "hw", 10)],
    [points("a", 10), coded("b", "PENDING")],
    onlyHomework,
  );
  assert.equal(result.percent, 100);
  assert.equal(result.pending, 1);
});

test("extra credit carries a student above 100", () => {
  const result = grade(
    [assignment("a", "hw", 100), assignment("x", "hw", 0, true)],
    [points("a", 100), points("x", 5)],
    onlyHomework,
  );
  assert.equal(result.percent, 105);
  assert.equal(letterFor(result.percent, bands), "A");
});

test("points above the total are kept, not clamped", () => {
  const result = grade([assignment("a", "hw", 100)], [points("a", 105)], onlyHomework);
  assert.equal(result.percent, 105);
});

test("a late penalty comes off the points", () => {
  const result = calculateStudentGrade({
    mode: "WEIGHTED_CATEGORIES",
    categories: onlyHomework,
    assignments: [assignment("a", "hw", 10)],
    scores: [{ assignmentId: "a", points: 9, treatment: "ZERO", penaltyPercent: 10 }],
    bands,
  });
  assert.equal(result.percent, 81);
});

test("a category with nothing marked yet does not drag the grade down", () => {
  const result = grade([assignment("a", "hw", 10)], [points("a", 9)]);
  // Tests are worth 80%, but nothing in them is marked, so homework carries it.
  assert.equal(result.percent, 90);
});

test("drop lowest ignores the worst result", () => {
  const result = grade(
    [assignment("a", "hw", 10), assignment("b", "hw", 10), assignment("c", "hw", 10)],
    [points("a", 10), points("b", 10), points("c", 0)],
    [{ id: "hw", name: "Homework", weight: 100, dropLowest: 1 }],
  );
  assert.equal(result.percent, 100);
});

test("weight inside a category is relative", () => {
  const heavy = { ...assignment("b", "hw", 10), weight: 3 };
  const result = grade([assignment("a", "hw", 10), heavy], [points("a", 10), points("b", 0)], onlyHomework);
  // 10 earned of 40 possible once the second is counted three times over.
  assert.equal(result.percent, 25);
});

test("drafts count for nothing", () => {
  const draft = { ...assignment("b", "hw", 10), status: "DRAFT" as const };
  const result = grade([assignment("a", "hw", 10), draft], [points("a", 10), points("b", 0)], onlyHomework);
  assert.equal(result.percent, 100);
});

test("an unmarked assignment is only chased once it is due", () => {
  const future = { ...assignment("b", "hw", 10), dueOn: new Date("2027-01-01") };
  const notYetDue = grade([assignment("a", "hw", 10), future], [points("a", 10)], onlyHomework);
  assert.equal(notYetDue.ungraded, 0);
  assert.equal(notYetDue.percent, 100);

  // The same assignment, once its due date has passed, is work to chase.
  const overdue = { ...assignment("b", "hw", 10), dueOn: new Date("2026-09-10") };
  const past = grade([assignment("a", "hw", 10), overdue], [points("a", 10)], onlyHomework);
  assert.equal(past.ungraded, 1);
  assert.equal(past.percent, 100);
});

test("nothing marked at all is null, not zero", () => {
  const result = grade([assignment("a", "hw", 10)], []);
  assert.equal(result.percent, null);
  assert.equal(result.letter, null);
});

test("total points mode ignores the categories", () => {
  const result = calculateStudentGrade({
    mode: "TOTAL_POINTS",
    categories,
    assignments: [assignment("a", "hw", 10), assignment("b", "test", 90)],
    scores: [points("a", 5), points("b", 45)],
    bands,
  });
  assert.equal(result.percent, 50);
});

test("weights that do not add to 100 are reported, not refused", () => {
  assert.equal(weightWarning(categories), null);
  assert.match(
    weightWarning([{ id: "hw", name: "Homework", weight: 30, dropLowest: 0 }]) ?? "",
    /30%/,
  );
});

test("a mark flagged late loses the school's late penalty, from the points as typed", () => {
  const penalty = markPenalty({ isLate: true, codePenaltyPercent: null }, 10);
  assert.equal(penalty, 10);
  const result = grade(
    [assignment("hw1", "hw", 10)],
    [{ assignmentId: "hw1", points: 9, treatment: null, penaltyPercent: penalty }],
    [{ id: "hw", name: "Homework", weight: 100, dropLowest: 0 }],
  );
  assert.equal(result.percent, 81);
});

test("a mark not flagged late keeps its own code's penalty, and the two never stack", () => {
  assert.equal(markPenalty({ isLate: false, codePenaltyPercent: null }, 10), null);
  assert.equal(markPenalty({ isLate: false, codePenaltyPercent: 10 }, 25), 10);
  assert.equal(markPenalty({ isLate: true, codePenaltyPercent: 10 }, 25), 25);
});
