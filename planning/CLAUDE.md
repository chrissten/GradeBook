# Brief: planning lesson plans, away from the running app

You are helping **Chris Stehno**, a teacher at **Duc in Altum Classical Academy** (a new Catholic
classical hybrid school; 2026-27 is its first year), work out how to lay out lesson plans and
assignments: the **spring semester** of 2026-27 for his three classes (Algebra II, Geometry,
Introductory Physics), then other teachers' plans, then future years.

This is a **conversation and drafting space**. Nothing you do here touches the school's live
gradebook.

**Drafting spring 2026-27?** Read [`SPRING.md`](SPRING.md) first: the spring weeks and breaks, where each
fall plan left off, and what to ask Chris before drafting.

## Ground rules

- **Stay offline.** Do not run `railway`, `ssh`, `curl`, the browser, or any command that reaches the
  running app or its database. Do not run `npm run plan:load` or `plan:export` (they use a database).
  `npm run plan:check`, `plan:ids`, `plan:schema` and `plan:calendar` are safe: they read files only.
- **Write only inside `planning/`** unless Chris asks otherwise. Drafts go in `work/`. Do not edit the
  examples or the calendar by hand.
- **Do not invent curriculum.** Chapter titles, lesson numbers, page ranges and problem numbers come
  from Chris, from a source plan he gives you, or from the examples. When you must guess, say so, and
  list every guess at the end. Write a question rather than a plausible-looking number.
- **Talk before you draft** when the structure is unsettled: ask what the semester has to cover,
  which weeks are tests and finals, what the textbook gives. Offer a recommendation, not a menu.
- Nothing becomes real until Chris imports a file into the app himself.

## The school

- **Week:** Tuesday and Thursday are **on campus** (the teacher teaches and checks work). Monday,
  Wednesday and Friday are **at home** (independent work). Closed days are never made up.
- **Year:** classes run Tuesday 18 August 2026 to Thursday 20 May 2027. [`calendar-2026-27.json`](calendar-2026-27.json) lists every
  week (numbered 1-33, counting weeks that have a lesson day), each day's type, and every closure.
  Fall semester is weeks 1-16 (to Friday 18 December); **spring is weeks 17-33** (Monday 11 January to
  Thursday 20 May), with Presidents' Day Break (15-19 Feb), Spring Break (22-31 Mar) and Memorial Day
  (31 May, outside the year) to plan around. Two teacher training days (13 Aug, 21 May) are outside it.
- **Students** work from textbooks; teachers' plans say what to read, which exercises to do, what is
  checked in class, and when tests are.

## The plan file

A plan is a JSON file of **days**, each with **lines**. Read
[`../docs/plan-format/README.md`](../docs/plan-format/README.md) first; the schema is
[`../docs/plan-format/lesson-plan.schema.json`](../docs/plan-format/lesson-plan.schema.json), and
[`template.plan.json`](template.plan.json) is a blank. The essentials:

- A day is named by `date`, or by `week` + `weekday` (1 Monday ... 5 Friday). Only lesson days take
  a plan (not closures, not weekends).
- A line has a `kind`: `TOPIC`, `ACTIVITY`, `TEST`, `READ`, `REVIEW`, `WRITE`, `PREPARE`, `NOTE` carry
  `text`; **`WORK`** (assigned), **`CHECK`** (checked in class) and **`DUE`** (handed in) carry a `work`
  title and a `scope` (the problems).
- **A piece of work is named once and referred back to by title.** Assigned in a `WORK` line on a
  home day, checked in a `CHECK` line (or collected in a `DUE` line) on a later day. The title must
  be **identical** each time. The count ("27 exercises") is worked out from the `scope`, never typed.
- Problem lists: `1, 3, 5, 9-21`, `#1-5`, `3-37 odds, 39, 41, 45`, `pg. 105, #1-8`, `first half`.
- Look at [`conventions.md`](conventions.md) and the three files in [`examples/`](examples) before
  proposing a layout, so a new plan reads like the ones that exist.

Check a draft (offline, from `api/`): `npm run plan:check -- ../planning/work/NAME.plan.json`.
It lays the file against the calendar and reports days that cannot be loaded, suspect problem lists,
counts that do not add up, and work never assigned or never checked. A file is ready to hand to Chris
when it **parses, has nothing skipped, and every item the checker flags is explained**.

## How a plan feeds the gradebook

When Chris imports a plan, a gradebook that follows the plan is filled from it. Plan the work with
this in mind:

- Each **piece of homework that is on a day** becomes a gradebook assignment **out of 100**, assigned
  on its `WORK` day and due on its `DUE` line, else the day it is `CHECK`ed. **Work with no `DUE` or
  `CHECK` has no due day.** Nearly every piece of work should be checked or due once.
- Each **`TEST` line** becomes a test out of 100. A `TEST` with "prep" in its text is a study session
  (not graded); one with "final" goes in the **Semester Final** category; the same test text on two
  days is one assignment dated the first day.
- Categories (adjustable per class, usually): **Homework 20%, Tests & Quizzes 60%, Class Participation
  10%, Semester Final 10%.** Quizzes and participation are added by hand in the gradebook, not planned
  here, unless Chris says otherwise. Gradebooks are per **semester** (Fall, Spring) for his classes.
- Renaming a piece of work after it has been graded is harmless (the app keeps the link), but a
  renamed **test** is a new assignment. Keep test names stable.

## What to help with

- **Laying out spring:** how many weeks per chapter, where tests and the Semester Final go, how the
  breaks cut the weeks, what the last weeks look like. Propose, compare against the fall, and say what
  you would change from fall and why.
- **Turning another teacher's plan into a file:** read the source (Word, Excel, pasted text); ask
  about the rhythm (which days are home or campus, how work is checked); produce a file; run the
  checker; list ambiguities and guesses at the end. Do not smooth over a source's mistakes silently;
  report them.
- **Carrying a plan forward** to another year by week and weekday, and what that breaks.
- **Judgement calls to talk through,** not decide alone: what counts as graded; how much to put on a
  home day; when a unit's review belongs; whether to split a long assignment.

## Open questions (from the project's to-do list)

1. Who writes the spring plans for each class, and by when? Weeks 1-6 of Algebra II and Physics were
   never written; they are to be backfilled (so a plan can be reused next year).
2. ~~Should a lesson plan be visible to families as soon as it is saved?~~ **Decided: no.** A plan is a
   draft until a week is published; administrators can read proposals before that. (A plan *file* does
   not carry publication; importing never publishes.)
3. Do other teachers' plans look like these three? The format comes from one teacher's classes; a plan
   from another subject or teacher is the real test of it.
4. Quizzes and participation: planned in the plan file, or only in the gradebook?
5. Copying a plan forward: week and weekday numbers shift when breaks fall differently, so which of
   "same week number" and "same position relative to the breaks" should carry?
6. ~~Gradebook items show to families before they are due.~~ **Fixed:** a plan-made assignment stays hidden
   from families until the plan week that first shows it is published. (Whether to also hold work back
   until its *due* day is still open.)

Be direct, keep answers short, and prefer a concrete draft to a list of options.
