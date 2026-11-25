# Drafting the spring semester (start here)

This is the hand-off for a **separate conversation** (no app, no database) about laying out the
spring 2026-27 lesson plans for **Algebra II, Geometry and Introductory Physics**. Everything you
need is in this folder. Nothing you do here touches the running app; a plan only goes live when
Chris imports a file into the site himself.

## Begin

Open a Claude Code session **in this folder** (it loads `CLAUDE.md`, which holds the ground rules and
tells the assistant to stay offline):

```powershell
cd C:\Users\chris\OneDrive\Code\GradeBook\planning
claude
```

Then paste something like:

> We are drafting the spring semester lesson plans. Read `SPRING.md`, `CLAUDE.md`, `conventions.md`
> and the plan file format (`../docs/plan-format/README.md`), look at `examples/` and
> `calendar-2026-27.json`, and then ask me what to settle first. Start with **Geometry**. Draft into
> `work/geometry.spring.plan.json`, check it with `npm run plan:check` as you go, and list every
> guess you make. Do not invent chapter titles, lesson numbers, page ranges or problem numbers:
> ask me.

## What you are making

One **plan file** per class, covering **weeks 17 to 33**, written into `work/`:

| File | Class |
| --- | --- |
| `work/algebra-ii.spring.plan.json` | Algebra II |
| `work/geometry.spring.plan.json` | Geometry |
| `work/physics.spring.plan.json` | Introductory Physics |

The format is in [`../docs/plan-format/README.md`](../docs/plan-format/README.md); a blank is
[`template.plan.json`](template.plan.json) and three finished fall files are in [`examples/`](examples).
In short: a file is a list of **days** (`date`, or `week` + `weekday` 1-5); a day is a list of
**lines** (`kind` + `text`, or for `WORK`, `CHECK` and `DUE` a `work` title and a `scope`). Write each piece
of work's title **identically** every time it appears, because the title is what ties the day it is
assigned to the day it is checked. Name days by `week` + `weekday` while drafting if that is easier
(week 17 Monday is 11 January); the checker turns them into dates.

Check a file at any point (offline):

```powershell
cd ..\api
npm run plan:check -- ..\planning\work\geometry.spring.plan.json
```

A draft is **ready for Chris** when it parses, has **nothing under "Cannot be loaded"**, every
problem-list warning is explained, and every "Worth knowing" line (work never assigned, or never
checked) is intended.

## The spring calendar

Spring runs **Monday 11 January to Thursday 20 May 2027**: **weeks 17 to 33**, **81 lesson
days** (33 on campus, Tuesday and Thursday; 48 at home, Monday, Wednesday and Friday). Closed days are
never made up. The full detail is in [`calendar-2026-27.json`](calendar-2026-27.json).

| Week | Dates | Lesson days | Breaks |
| --- | --- | --- | --- |
| 17 | Jan 11 to Jan 15 | 5 |  |
| 18 | Jan 18 to Jan 22 | 5 |  |
| 19 | Jan 25 to Jan 29 | 5 |  |
| 20 | Feb 1 to Feb 5 | 5 |  |
| 21 | Feb 8 to Feb 12 | 5 |  |
| 22 | Feb 22 to Feb 26 | 5 |  |
| 23 | Mar 1 to Mar 5 | 5 |  |
| 24 | Mar 8 to Mar 12 | 5 |  |
| 25 | Mar 15 to Mar 19 | 5 |  |
| 26 | Mar 29 to Apr 2 | 2 | Spring Break: Mon, Tue, Wed off |
| 27 | Apr 5 to Apr 9 | 5 |  |
| 28 | Apr 12 to Apr 16 | 5 |  |
| 29 | Apr 19 to Apr 23 | 5 |  |
| 30 | Apr 26 to Apr 30 | 5 |  |
| 31 | May 3 to May 7 | 5 |  |
| 32 | May 10 to May 14 | 5 |  |
| 33 | May 17 to May 21 | 4 | Teacher training day: Fri off |

- **Presidents' Day Break (15-19 February) and the first week of Spring Break (22-26 March) are not
  weeks at all** in the numbering: they hold no lesson days, so the weeks either side of them are
  consecutive (week 21 is followed by week 22, whatever the date). A plan written by `week` + `weekday` is
  therefore never asked to fill a week the school is closed.
- **Week 26** (29 March) has only Thursday and Friday; **week 33** has no Friday (teacher training day,
  21 May), so the last lesson day is **Thursday 20 May**.
- **Fall ended Friday 18 December**, with finals on Tuesday 15 and Thursday 17 December. A semester break
  of three weeks (Christmas Break to 8 January) separates the two.

## Where each fall plan left off

Read from the last days of `examples/`. These are facts to start from, **not** a decision about what
comes next; ask Chris what the spring syllabus is.

- **Algebra II** ended in **Chapter 6** (Lessons 6.3 and 6.4, then the Summary Exercises, pp. 419-420, set on
  16 and 18 December). Chapter tests (2 to 5) fell on Tuesdays. Fall finals were "Fall Semester Finals" on
  15 and 17 December, preceded by two "Final Preparation" sessions. **Weeks 1-6 were never written** (the
  school is new), so the fall file starts at week 7.
- **Geometry** ended in **Chapter 8**: Chapter 7 Summary and Review was assigned on 16 December and checked
  on the 17th, which is also when "Instruction Ch. 8 L1 & L2" was taught; Ch. 8 L1 and L2 were assigned on the
  18th. Chapter tests (1 to 6) fell on Tuesdays and Thursdays; the final was "Fall Semester Final" on 15
  December. This is the only plan that covers weeks 1-16.
- **Introductory Physics** ended with **Chapter 7** readings (7.1 Measuring Temperature, 7.2 Heat and Heat
  Transfer) assigned on 18 December. Chapter tests (3 to 5) fell on 15 October and 3 and 17 November; "Fall Semester Physics Final"
  was on 17 December, and 15 December is a lesson day with "no class: Final exams". Weeks 1-6 were never
  written.

## Decide these first

Ask Chris; do not assume. They shape everything else.

1. **The spring syllabus for each class**: which chapters and lessons, in what order, and the textbook's
   exercise sets (and which problems). The assistant cannot know these.
2. **How many weeks per chapter**, and where the **tests** go. In the fall every class tested on a
   chapter boundary; do spring chapters get the same rhythm?
3. **The Semester Final** (10% of the grade): which days, and the review that leads to it. Last fall's
   "Final Preparation" sessions are study sessions and are not graded (a test with "prep" in its name is skipped
   by the gradebook).
4. **The days around the breaks**: what happens in week 26 (two lesson days) and week 33 (four), and the
   review before the break.
5. **Quizzes and participation**: they are graded but **not** in the plan; they are added in the gradebook by
   hand. Say if any should be planned lines.
6. **Backfilling weeks 1-6** of Algebra II and Physics (for reuse next year) is a separate job; ignore it here.

## What the plan becomes in the app

Knowing this changes how you draft:

- **A plan is private until published.** A week is a draft until a teacher or an administrator publishes
  it; drafts are read by the class's teachers and by administrators (so an admin can review a proposed plan),
  and by nobody else. Families and students see only published weeks, and the **Word and plan-file
  downloads leave drafts out** for them. Importing a plan file **never publishes** anything.
- **The gradebook fills from it.** In a gradebook that follows the plan (Chris's three classes have a Fall and a
  Spring one), every **piece of homework that is on a day** becomes an assignment out of 100, assigned on its
  `WORK` day and **due on its `DUE` line, else the day it is `CHECK`ed**; every `TEST` line becomes a test out of
  100 (one with "final" in its name goes in the Semester Final category). So **give every piece of work a
  `CHECK` or a `DUE`**: without one it has no due day. A plan-made assignment is also held back from families
  until the plan week that first shows it is published.
- **Families are told when it changes.** Once a week is published, an edit to it (or publishing the next
  week) sends each family and student one notice, ten minutes after the last save, so a lot of small
  edits to a published week are one message. Finish a week while it is still a draft. Families also get
  a **To do** list built from the published plans: homework appears on the day it is checked or handed
  in, so give every piece of work a `CHECK` or `DUE`.
- **A teacher who is also a parent** sees every draft in classes they teach and, in any other class where
  they only have a child, the parent view (published only). A student sees only their own classes, never a
  sibling's.

## Getting it into the app

When a file is ready, Chris loads it himself: the class's **Lesson plan** page, **Import plan file**, read the
preview (days it fills, days it cannot and why, anything worth a second look), then **Load**. It replaces
only the days the file names. Then **Publish** the weeks (the status row on the plan page) when they should go
to families. To start from what the app has now instead, **Download… → Plan file** gives the fall plan in
exactly this format.

For a quick orientation inside this folder: [`README.md`](README.md) (the kit), [`CLAUDE.md`](CLAUDE.md) (the
brief), [`conventions.md`](conventions.md) (how the three fall plans read).
