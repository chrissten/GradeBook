import assert from "node:assert/strict";
import test from "node:test";
import {
  assignmentSlug,
  codeProblem,
  codesForTitles,
  makeCode,
  nameKey,
  subjectCodeFor,
  uniqueCode,
  yearTag,
} from "./assignmentCode.js";

test("the school year runs July to June", () => {
  assert.equal(yearTag("2026-08-18"), "2627");
  assert.equal(yearTag("2026-12-31"), "2627");
  assert.equal(yearTag("2027-01-11"), "2627");
  assert.equal(yearTag("2027-05-20"), "2627");
  assert.equal(yearTag("2027-08-17"), "2728");
});

test("class codes come from the class name", () => {
  assert.equal(subjectCodeFor("Algebra II"), "Alg2");
  assert.equal(subjectCodeFor("Algebra 2"), "Alg2");
  assert.equal(subjectCodeFor("Algebra I"), "Alg1");
  assert.equal(subjectCodeFor("Geometry"), "Geom");
  assert.equal(subjectCodeFor("Introductory Physics"), "Phys");
  assert.equal(subjectCodeFor("Latin II"), "Latin2");
  assert.equal(subjectCodeFor("Math 7 (Period 3)"), "Math7");
  assert.equal(subjectCodeFor("Art"), "Art");
});

// The titles are the real ones from the three class plans.
test("the assignment part keeps chapter and lesson numbers and drops page numbers", () => {
  const cases: [string, string][] = [
    // Algebra II
    ["Chapter 5. Lesson 5.1 Exercises", "5.1_Exercises"],
    ["Chapter 6. Lesson 6.5 Exercises", "6.5_Exercises"],
    ["Lesson 2.5", "2.5"],
    ["Chapter 2: Review Exercises. pp. 222 - 224", "2_Review_Exercises"],
    ["Chapter 2 Mixed Review Exercises. pg. 224", "2_Mixed_Review_Exercises"],
    ["Chapters R-2 Cumulative Review Exercises. pp. 227 - 228", "R-2_Cumulative_Review_Exercises"],
    ["Chapters R-6 Cumulative Review Exercises. pp. 452 - 453", "R-6_Cumulative_Review_Exercises"],
    // Geometry
    ["Ch. 7 L1", "7.1"],
    ["Ch. 7 L1 Set III", "7.1_Set_III"],
    ["Ch. 6 Summary and Review", "6_Summary_and_Review"],
    ["Ch. 1 Algebra Review", "1_Algebra_Review"],
    // Physics
    ["Ch. 4 Energy: Calculation Set 1, pg. 105", "4_Energy_Calculation_Set_1"],
    ["Energy Calculation Set 2, pp. 105 -106", "Energy_Calculation_Set_2"],
    ["Ch. 5 Exercises Basic Momentum Comp., pg. 122", "5_Exercises_Basic_Momentum_Comp"],
    ["Weekly Review Guide 4", "Weekly_Review_Guide_4"],
    ["Lab Report 2", "Lab_Report_2"],
    ["Chapter 3 Exercises Newton’s Second Law", "3_Exercises_Newtons_Second_Law"],
    ["Chapter 3 Exercises Newton�s Second Law", "3_Exercises_Newtons_Second_Law"],
    ["Ch. 7 Temperature Unit Conversions, pg. 172", "7_Temperature_Unit_Conversions"],
    ["Ch. 7 Heat Transfer and Kinetic Theory Study Questions, pp. 172 - 173", "7_Heat_Transfer_and_Kinetic_Theory"],
  ];
  for (const [title, expected] of cases) {
    // The long Physics title is cut at a word end; everything else is whole.
    const got = assignmentSlug(title);
    if (title.startsWith("Ch. 7 Heat Transfer")) assert.ok(got.startsWith("7_Heat_Transfer_and_Kinetic_Theory"), got);
    else assert.equal(got, expected, title);
  }
});

test("a whole ID reads year, class, assignment", () => {
  assert.equal(
    makeCode({ day: "2026-11-20", subject: "Alg2", title: "Chapter 5. Lesson 5.1 Exercises" }),
    "2627_Alg2_5.1_Exercises",
  );
  assert.equal(makeCode({ day: "2027-02-02", subject: "Geom", title: "Ch. 8 L2 Set III" }), "2627_Geom_8.2_Set_III");
});

test("what is left of a title is always a valid ID, however odd the title", () => {
  for (const title of ["", "   ", "???", "pg. 12", "Ünïcode — dashes & “quotes”", "x".repeat(300)]) {
    const code = makeCode({ day: "2026-09-01", subject: "Alg2", title });
    assert.equal(codeProblem(code), null, `${JSON.stringify(title)} -> ${code}`);
    assert.ok(code.length <= 80);
  }
  assert.equal(assignmentSlug("???"), "Assignment");
});

test("two titles that boil down to the same words get told apart", () => {
  const taken = new Set(["2627_Geom_7.1"]);
  assert.equal(uniqueCode("2627_Geom_7.1", taken), "2627_Geom_7.1_2");
  assert.equal(uniqueCode("2627_Geom_7.2", taken), "2627_Geom_7.2");
  const codes = codesForTitles(
    [
      { title: "Ch. 7 L1", day: "2026-11-02" },
      { title: "Chapter 7. Lesson 7.1", day: "2026-11-02" },
      { title: "Ch. 7 L1", day: "2026-11-02" },
    ],
    "Geom",
  );
  assert.deepEqual([...codes], [
    ["Ch. 7 L1", "2627_Geom_7.1"],
    ["Chapter 7. Lesson 7.1", "2627_Geom_7.1_2"],
  ]);
});

test("a typed ID is checked", () => {
  assert.equal(codeProblem("2627_Alg2_5.1_Exercises"), null);
  assert.ok(codeProblem(""));
  assert.ok(codeProblem("has space"));
  assert.ok(codeProblem("slash/inside"));
  assert.ok(codeProblem("_leading"));
  assert.ok(codeProblem("a".repeat(81)));
});

test("typed names match a roster ignoring case, spacing, accents and punctuation only", () => {
  assert.equal(nameKey("  Mary-Kate  O'Brien "), nameKey("mary kate obrien"));
  assert.equal(nameKey("José Núñez"), nameKey("jose nunez"));
  assert.notEqual(nameKey("Stuart Brull"), nameKey("Stewart Brull"));
  assert.notEqual(nameKey("Joe Smith"), nameKey("Joseph Smith"));
});
