import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cleanItems,
  cleanTitle,
  formatProblems,
  itemSize,
  parseProblems,
  problemListWarnings,
  unionProblems,
} from "./plans.js";

test("a semicolon starts a set with its own numbering, and every problem is counted", () => {
  // Geometry's algebra reviews are two sets that each start at 1.
  assert.equal(parseProblems("1-10; 1-25 odds")?.length, 23);
  assert.equal(parseProblems("2-24 evens; 2-24 evens")?.length, 24);
  assert.equal(parseProblems("1-35 odds; 1-61 odds")?.length, 49);
  assert.deepEqual(problemListWarnings("1-10; 1-25 odds"), []);
  assert.deepEqual(itemSize({ kind: "WORK", scope: "1-10; 1-25 odds" }, []), { shown: "1-10; 1-25 odds", count: 23 });
  // A check adds up what was assigned without folding one set into the other.
  assert.deepEqual(itemSize({ kind: "CHECK", scope: null }, ["1-10; 1-25 odds"]), {
    shown: "1–10; 1–25 odd",
    count: 23,
  });
  // Assigned in parts, sets are matched by their order.
  assert.equal(unionProblems(["1-4; 1-4", "5-8; 3-6"]).length, 14);
  // A stray semicolon adds nothing, and a set that is not numbers leaves the list uncounted.
  assert.equal(parseProblems("1-5;")?.length, 5);
  assert.equal(parseProblems("1-5; first half"), null);
  // A typo inside one set is still flagged.
  assert.deepEqual(problemListWarnings("1-3; 1, 3, 3"), ["3 is listed twice"]);
  // Without the semicolon a repeat is still one problem.
  assert.equal(parseProblems("1-10, 1-10")?.length, 10);
});

/* The lines below are copied from the school's own plans (Algebra 2 and Introductory
   Physics), spacing and all. */

test("an Algebra problem list counts the way the plan's own '(22 exercises)' does", () => {
  // Lesson 2.6 Exercises, Monday of week 7: the check on Tuesday says "(22 exercises)".
  const lesson26 = "1,  3,  5,  9,  13,  17,  21,  25,  29,  33,  37,  41,  45,  47,  49,  51,   \n    53,  57,  61,  65,  69,  73.";
  assert.equal(parseProblems(lesson26)?.length, 22);
  // Chapter 2 Review Exercises: odd 1-53, and the check says "(27 exercises)".
  const review = "1,  3,  5,  7,  9,  11,  13,  15, 17,  19,  21,  23,  25,  27,  29,  31,   33,  35,  37,  39,  41,  43,  45,  47,  49,  51,  53.";
  assert.equal(parseProblems(review)?.length, 27);
  // Lesson 3.3 Exercises: the check says "(20 exercises)".
  const lesson33 = "1,  3,  5,  7,  9,  11,  13,  15,  19,  23,  27,  31,  35,  39,  43,  47,   51,  55,  59,  63.";
  assert.equal(parseProblems(lesson33)?.length, 20);
});

test("a range counts every number in it", () => {
  assert.deepEqual(parseProblems("1 - 10"), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(parseProblems("1 – 14")?.length, 14); // an en dash, as Word types it
  assert.equal(parseProblems("1,  2,  3,  5,  7,  9")?.length, 6);
});

test("page references are not problems", () => {
  // Physics: "Calculation Set 1, pg. 105, #1-8"; "Energy Calculation Set 2, pp. 105 -106, #1-2"
  assert.deepEqual(parseProblems("pg. 105, #1-8"), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(parseProblems("pp. 105 -106, #1-2"), [1, 2]);
  assert.deepEqual(parseProblems("pg. 381.  1,  3,  5"), [1, 3, 5]);
  assert.deepEqual(parseProblems("#1-5"), [1, 2, 3, 4, 5]);
  assert.deepEqual(parseProblems("(1-8)"), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test("text that is not a list of numbers is not counted", () => {
  for (const text of ["first half", "work second half", "5.1", "Lesson 2.6", "", "  "]) {
    assert.equal(parseProblems(text), null, text);
  }
  assert.equal(parseProblems(null), null);
  assert.equal(parseProblems(undefined), null);
  assert.equal(parseProblems("10 - 1"), null); // a range that runs backwards is a typo, not a list
});

test("a range can be odds or evens, mixed with single problems", () => {
  // "3-37 odds, 39, 41, 45": 3, 5 ... 37 is eighteen problems, then three more.
  const list = parseProblems("3-37 odds, 39, 41, 45");
  assert.equal(list?.length, 21);
  assert.deepEqual(list?.slice(0, 4), [3, 5, 7, 9]);
  assert.deepEqual(list?.slice(-5), [35, 37, 39, 41, 45]);

  // However a teacher writes it.
  const odds = [1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  for (const text of ["1-20 odds", "odd 1-20", "1-20 odd", "1-20 (odd)", "1-20 every odd", "1-20 odd numbers", "1–20 EO", "1-20, odds", "ODD 1-20"]) {
    assert.deepEqual(parseProblems(text), odds, text);
  }
  assert.deepEqual(parseProblems("2-10 evens"), [2, 4, 6, 8, 10]);
  assert.deepEqual(parseProblems("pg. 55, #1-9 odd"), [1, 3, 5, 7, 9]);
  // Each range keeps its own word.
  assert.deepEqual(parseProblems("1-7 odd, 2-8 even, 11"), [1, 2, 3, 4, 5, 6, 7, 8, 11]);
  assert.deepEqual(parseProblems("1-5, 7-13 odds"), [1, 2, 3, 4, 5, 7, 9, 11, 13]);
});

test("odd and even words that do not make a list leave the text uncounted", () => {
  for (const text of ["odds", "odd and even", "1-10 odd even", "4-4 odd", "oddly 1-5", "1-10 odd, odds"]) {
    assert.equal(parseProblems(text), null, text);
  }
});

test("an odd range that starts or ends on an even number says so", () => {
  assert.deepEqual(problemListWarnings("2-38 odds, 39"), ["2 is not odd, so it is left out", "38 is not odd, so it is left out"]);
  assert.deepEqual(problemListWarnings("1-53 odd"), []);
  assert.deepEqual(problemListWarnings("3-37 odds, 39, 41, 45"), []);
  assert.deepEqual(parseProblems("2-38 odds")?.[0], 3);
});

test("problems are written back compactly", () => {
  // Every-other runs read as odds or evens, from five numbers up.
  assert.equal(formatProblems(parseProblems("3-37 odds, 39, 41, 45")!), "3–41 odd, 45");
  assert.equal(formatProblems([2, 4, 6, 8, 10, 15]), "2–10 even, 15");
  assert.equal(formatProblems([1, 2, 4, 6, 8, 10, 12]), "1, 2, 4–12 even");
  assert.equal(formatProblems([1, 3, 5, 7, 8, 9]), "1, 3, 5, 7–9");
  assert.equal(formatProblems([1, 2, 3, 4, 5, 9, 13]), "1–5, 9, 13");
  assert.equal(formatProblems([1, 3, 5, 7]), "1, 3, 5, 7");
  assert.equal(formatProblems([5, 1, 2, 3, 3]), "1–3, 5");
  assert.equal(formatProblems([]), "");
});

test("a work set assigned in parts adds up across them", () => {
  // Physics: "Conservation of Momentum Computations, pg. 123, #1-4" on Friday and "#5-8" on
  // Monday, checked on Tuesday as "(1-8)".
  assert.deepEqual(unionProblems(["pg. 123, #1-4", "pp. 123 - 124, #5-8"]), [1, 2, 3, 4, 5, 6, 7, 8]);
  // A part that is not numbers is left out of the sum.
  assert.deepEqual(unionProblems(["first half", "#1-3", null]), [1, 2, 3]);
});

test("a check or a due date takes its size from what was assigned", () => {
  const assigned = ["pg. 123, #1-4", "pp. 123 - 124, #5-8"];
  assert.deepEqual(itemSize({ kind: "CHECK", scope: null }, assigned), { shown: "1–8", count: 8 });
  assert.deepEqual(itemSize({ kind: "DUE", scope: null }, assigned), { shown: "1–8", count: 8 });
  // ...unless it says otherwise.
  assert.deepEqual(itemSize({ kind: "CHECK", scope: "1-5" }, assigned), { shown: "1-5", count: 5 });
  // A WORK line is its own scope.
  assert.deepEqual(itemSize({ kind: "WORK", scope: "#1-5" }, assigned), { shown: "#1-5", count: 5 });
  // Odd ranges add up too, and read back as such.
  assert.deepEqual(itemSize({ kind: "CHECK", scope: null }, ["3-21 odds", "23-31 odds"]), { shown: "3–31 odd", count: 15 });
  assert.deepEqual(itemSize({ kind: "WORK", scope: "3-37 odds, 39" }, []), { shown: "3-37 odds, 39", count: 19 });
  // Work with no numbers has no count: Weekly Review Guide (first half / second half).
  assert.deepEqual(itemSize({ kind: "DUE", scope: null }, ["first half", "second half"]), { shown: null, count: null });
  assert.deepEqual(itemSize({ kind: "WORK", scope: "first half" }, []), { shown: "first half", count: null });
  // Other kinds have no size.
  assert.deepEqual(itemSize({ kind: "TOPIC", scope: null }, assigned), { shown: null, count: null });
});

test("a typo in a list is flagged, not hidden", () => {
  // Algebra, week 12 Wednesday: "51, 5, 59" (55 meant) and week 15 Friday: "29, 21, 33" (31 meant).
  assert.deepEqual(problemListWarnings("47, 51, 5, 59, 63"), ["5 comes after 51"]);
  assert.ok(problemListWarnings("27, 29, 21, 33").includes("21 comes after 29"));
  assert.ok(problemListWarnings("1, 3, 5, 3").includes("3 is listed twice"));
  assert.deepEqual(problemListWarnings("1, 3, 5, 9, 13"), []);
  assert.deepEqual(problemListWarnings("first half"), []);
  assert.deepEqual(problemListWarnings(null), []);
});

test("the stray 5 in '51, 5, 59' is a repeat of an earlier 5 and says so", () => {
  const list = "1, 3, 5, 7, 9, 11, 15, 19, 21, 23, 27, 29, 31, 35, 39, 43, 47, 51, 5, 59, 63, 67, 71, 75, 77";
  const warnings = problemListWarnings(list);
  assert.ok(warnings.some((w) => w.includes("5 is listed twice")), warnings.join("; "));
  // It still counts what is there (24 different problems), and the typo is the warning's job.
  assert.equal(parseProblems(list)?.length, 24);
});

test("a day's lines are tidied and each kind holds what it must", () => {
  const items = cleanItems([
    { kind: "TOPIC", text: "  Chapter 3. Lesson 3.1 & 3.2 ", notes: ["", "  Take notes  ", " "] },
    { kind: "WORK", work: "Lesson  3.2   Exercises", scope: " 1, 3, 5 ", text: "ignored" },
    { kind: "CHECK", work: "Lesson 3.2 Exercises" },
  ]);
  assert.deepEqual(items, [
    { kind: "TOPIC", text: "Chapter 3. Lesson 3.1 & 3.2", scope: null, notes: ["Take notes"], work: null },
    { kind: "WORK", text: "", scope: "1, 3, 5", notes: [], work: "Lesson 3.2 Exercises" },
    { kind: "CHECK", text: "", scope: null, notes: [], work: "Lesson 3.2 Exercises" },
  ]);
});

test("a line with nothing to say, or a piece of work with no name, is refused", () => {
  assert.throws(() => cleanItems([{ kind: "TOPIC", text: "   " }]), /Line 1 needs some text/);
  assert.throws(() => cleanItems([{ kind: "READ" }]), /needs some text/);
  assert.throws(() => cleanItems([{ kind: "WORK", work: " " }]), /which piece of work/);
  assert.throws(() => cleanItems([{ kind: "DUE" }]), /which piece of work/);
  assert.throws(() => cleanItems([{ kind: "NOTE", text: "x".repeat(1001) }]), /too long/);
  assert.throws(
    () => cleanItems(Array.from({ length: 61 }, () => ({ kind: "NOTE" as const, text: "x" }))),
    /at most 60/,
  );
  assert.throws(
    () => cleanItems([{ kind: "NOTE", text: "x", notes: Array.from({ length: 13 }, () => "n") }]),
    /more than 12 notes/,
  );
});

test("a work set's title is one line with single spaces", () => {
  assert.equal(cleanTitle("  Weekly   Review\n Guide  9 "), "Weekly Review Guide 9");
});
