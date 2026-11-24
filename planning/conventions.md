# How the three fall plans are laid out

Counted from `examples/` (the plans as loaded into the app on 2026-11-24). The weeks are the
school's instructional weeks (`calendar-2026-27.json`); the fall semester is weeks 1-16, ending
Friday 18 December. Spring is weeks 17-33 (Monday 11 January to Thursday 20 May).

**The rhythm of the school week.** Tuesday and Thursday are **on campus**: the teacher teaches and
checks. Monday, Wednesday and Friday are **at home**: independent work. Closures are never made up.

Every class works the same way underneath: **work is assigned on a home day, then checked (or
collected) on the next campus day.** Instruction on campus is about what is coming; the home days
are practice. The plan records each piece of work once and refers back to it by title.

## Algebra II (Mr Stehno) · weeks 7-16 · 49 days · 93 lines · 30 pieces of work

Written by week and weekday, with no dates. Weeks 1-6 were never written down (the school is new);
they are to be backfilled.

| | Lines |
| --- | --- |
| Mon (home) | `WORK` lesson exercises (9 in 10 Mondays), `READ` "Preview Chapter N Summary" |
| Tue (campus) | `ACTIVITY` Memory Work, `TOPIC` the chapter, then `CHECK` and `DUE` lines for the earlier days' work; **chapter tests are on Tuesdays** (`TEST` "Chapter 2 Test" to 5) |
| Wed (home) | `WORK`, `READ` |
| Thu (campus) | `TOPIC` the lesson, `ACTIVITY` Memory work, `CHECK` / `DUE` |
| Fri (home) | `WORK` only (11 lines) |

- Problem lists are mostly explicit odd lists (`1, 3, 5, 9, 13, 17 …`), copied from the textbook's
  assignment. A check on Tuesday says how many exercises ("22 exercises") and the plan counts it.
- Ends with two days of `TEST` "Fall Semester Finals" (a two-day exam: one gradebook assignment),
  preceded by `TEST` "Fall Semester Final Preparation A" and "B" (study sessions: not graded).
- Three problem lists have a typo the checker flags (a number written twice or out of order).

## Geometry (Mr Stehno) · weeks 1-16 · 77 days · 188 lines · 61 pieces of work

From an Excel file with one table per week and real dates. The only plan that covers weeks 1-6.

| | Lines |
| --- | --- |
| Mon (home) | `WORK` only: the lesson's exercises, and **Set III** where there is one |
| Tue (campus) | `ACTIVITY` Memory work, `TOPIC` "Instruction Ch. 1 L5 & Algebra review", `CHECK` of the last independent work (34 checks over 15 Tuesdays), chapter `TEST` |
| Wed (home) | `WRITE` "Update your running list of Definitions, Theorems, Postulates, and Constructions." + `WORK` |
| Thu (campus) | `TOPIC`, `CHECK` (19), a few `TEST` |
| Fri (home) | `WRITE` the same running list + `WORK` (23 lines) |

- Work is titled `Ch. 3 L2`. **Set III** problems are numbered from 1 again, so each lesson's Set III
  is its own piece of work: `Ch. 3 L2 Set III`.
- **No `DUE` lines at all**: everything is checked in class (`CHECK`), and that day is the due day.
- Tests are `Test Chapter N`, then `Fall Semester Final` on 15 December.
- The spreadsheet's own counts are one short for a range that does not start at 1 (it counts `9-18`
  as 9); the plan counts correctly and the loader reported where they differ.
- Chapter 7 Summary and Review is two sets numbered from 1 (`1-35`, `1-61`) in one piece of work,
  which the checker flags as repeats; the document counted it as 61.

## Introductory Physics (Mr Stehno) · weeks 7-16 · 49 days · 174 lines · 28 pieces of work

From a Word document, a day per paragraph group, with dates. The densest plan.

| | Lines |
| --- | --- |
| Mon (home) | `READ`, `REVIEW` ("Review / study"), `WORK`, `PREPARE` (print and bring the lab), `WRITE` (a section of the lab report) |
| Tue (campus) | `TOPIC` chapter sections, `ACTIVITY` labs, `CHECK` / **`DUE`** (7), `TEST` on test days |
| Wed (home) | the same family of lines; 15 `WORK` lines in 10 Wednesdays |
| Thu (campus) | `TOPIC`, `ACTIVITY`, `CHECK` / `DUE` (12) |
| Fri (home) | `READ`, `REVIEW`, `WORK`, `WRITE` |

- Many **`DUE`** lines (19 in the fall): lab reports and study questions are *handed in* rather than
  checked. `Weekly Review Guide N` recurs every week.
- Recurring sentences kept as notes: "Check your answers and make corrections. Contact your teacher
  if you still need help" (21), "Take notes for class discussion and make flashcards." (16), "No
  checking at home: we will discuss it in class."
- 15 December is a lesson day with `noClass: "Final exams"`; the semester final is a `TEST`
  "Fall Semester Physics Final" on 17 December.
- Some work is assigned in two parts on two days and checked once (`#1-4` Friday, `#5-8` Monday).

## What carries across, and what does not

- **The weekly rhythm repeats**, almost mechanically in Algebra II. The fall's last weeks (review,
  finals) are not a pattern for spring's first weeks.
- **Titles are identity.** The same work must be written identically each time it appears.
- **The calendar changes between years.** A plan written by week and weekday can be moved to next
  year's calendar, but week numbers are counted over lesson-bearing weeks, so they shift if the
  breaks fall differently.
- **Closures are not made up.** A day that falls on a break is dropped; its work is not moved by the
  app, so a plan has to choose where it goes.
