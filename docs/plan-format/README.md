# The lesson plan file

One class's lesson plan as a plain `.json` file: the days it meets and what happens on each.
The same file is what **the site downloads** (plan page → *Download…* → *Plan file*), what **the
site loads** (*Import plan file*), what the Word and Excel extractors write, and what you (or an
assistant) can write and edit with no app running.

```
app  ──Download plan file──▶  file  ──edit, or talk it over with an assistant──▶  file  ──Import──▶  app
```

- Format name `dia-lesson-plan`, **version 1**. Machine-readable rules: [`lesson-plan.schema.json`](lesson-plan.schema.json)
  (generated from the code that checks files, `api/src/lib/planFile.ts`, by `npm run plan:schema`).
- A blank starting point: [`planning/template.plan.json`](../../planning/template.plan.json).
  Real ones: `planning/examples/` (the three fall plans, as the app exports them).
- It is for you and for assistants. **Teachers do not write it**: they use the editor on the
  plan page, and the Word download is what goes to students and families.

## A file

```json
{
  "$schema": "../docs/plan-format/lesson-plan.schema.json",
  "format": "dia-lesson-plan",
  "version": 1,
  "class": "Geometry",
  "teacher": "Chris Stehno",
  "schoolYear": "2026-2027",
  "source": "Fall semester plan",
  "days": [
    {
      "date": "2026-09-14",
      "week": 5,
      "weekday": 1,
      "noClass": null,
      "items": [
        { "kind": "WRITE", "text": "Update your running list of Definitions, Theorems, Postulates, and Constructions.", "notes": [] },
        { "kind": "WORK", "work": "Ch. 3 L1", "scope": "1-31", "notes": [] },
        { "kind": "WORK", "work": "Ch. 3 L1 Set III", "scope": "1-3", "notes": [] }
      ]
    },
    {
      "date": "2026-09-15",
      "weekday": 2,
      "items": [
        { "kind": "ACTIVITY", "text": "Memory work" },
        { "kind": "TEST", "text": "Test Chapter 2" },
        { "kind": "CHECK", "work": "Ch. 3 L1" }
      ]
    }
  ]
}
```

## The file

| Field | Required | What it is |
| --- | --- | --- |
| `days` | yes | The days, in any order (they are sorted). |
| `format`, `version` | no | `"dia-lesson-plan"` and `1`. If present they must say that. |
| `class`, `teacher`, `schoolYear`, `source` | no | For people. The app loads the file into the class you choose; it does not read `class`. |
| `notes` | no | Free text for whoever edits the file. |
| `$schema` | no | Lets an editor such as VS Code check the file as you type. |
| `layout` | no | Which extractor read a Word or Excel plan. Kept for old files. |

Anything else is refused, so a typo (`"txt"` for `"text"`) is caught instead of silently dropped.

## A day

| Field | Required | What it is |
| --- | --- | --- |
| `date` | one of | `YYYY-MM-DD`. |
| `week` and `weekday` | …or both | The school's instructional week (the printed calendar's *Week* column, [`planning/calendar-2026-27.json`](../../planning/calendar-2026-27.json)) and the weekday, `1` Monday to `5` Friday. For a plan written without dates. If `date` is also given, the date wins. |
| `noClass` | no | Why the class does not meet on this lesson day (`"Final exams"`), or `null`. |
| `items` | yes | The day's lines, in the order they should read. |

Only a **lesson day** takes a plan: on campus (Tuesday and Thursday) or at home (Monday,
Wednesday and Friday), and not a closure or a teacher training day. A day that cannot take a plan
is left out and the report says why. Two entries for one date: the first is used.

## A line

Every line has a `kind`. The kinds as the plan screen and the Word document name them:

| `kind` | Shown as | Carries | Means |
| --- | --- | --- | --- |
| `TOPIC` | Class | `text` | What is taught that day. |
| `ACTIVITY` | Activity | `text` | Memory work, a lab, a discussion. |
| `TEST` | Test | `text` | A test or exam. Also becomes a gradebook test. |
| `READ` | Read | `text` | Reading to do. |
| `REVIEW` | Review / study | `text` | Material to review. |
| `WRITE` | Write | `text` | Something to write. |
| `PREPARE` | Prepare | `text` | Something to prepare or bring. |
| `NOTE` | Note | `text` | Anything else. |
| `WORK` | Complete | `work`, `scope` | A piece of work **assigned** that day. |
| `CHECK` | Independent work check | `work`, `scope` | The work is **checked in class** that day. |
| `DUE` | Due | `work`, `scope` | The work is **handed in** that day. |

Any line may also have `notes`: a list of sub-lines ("Check your answers and make corrections.").

### Work

A piece of work is named once and comes round again: assigned on one day (`WORK`), checked or
handed in on a later one (`CHECK` or `DUE`). The link between them is the **title**, so **write it
the same way every time**, down to the spacing and punctuation. A different spelling is a different
piece of work.

- The **size** ("27 exercises") is counted from the problem lists, never typed, so a check cannot
  disagree with the assignment it checks. A check or due line with no `scope` means *everything
  assigned*; give it a `scope` to say it covers only part (`"6-10"`).
- Work can be assigned in parts (`#1-4` on Friday, `#5-8` on Monday); the check adds them up.
- A piece of work with a due or check day is what the gradebook turns into an assignment (below).

### Problem lists (`scope`)

Read the way the school's plans write them:

| Written | Means |
| --- | --- |
| `1, 3, 5, 9-21` | those problems |
| `#1-5`, `(1-8)` | 1 to 5, 1 to 8 |
| `pg. 105, #1-8`, `pp. 105 - 106, #1-2` | page references are ignored |
| `3-37 odds, 39, 41, 45` | the odd numbers 3 to 37, then 39, 41 and 45 (21 problems) |
| `2-10 evens`, `odd 1-53`, `1-20 every odd`, `1-20 EO` | other ways to say odd or even |
| `1-10; 1-25 odds` | two sets numbered separately: 10 problems and 13 more (23) |
| `first half`, `all of it` | not numbers: shown as written, not counted |

A number written twice, or one that steps backwards (`29, 21, 33`), is flagged by the checker; the
list still counts, a repeated number once. When one piece of work has two sets that each have their
own numbering, **put a semicolon between them** so that both are counted. Give the sets separate
titles (`Ch. 3 L1` and `Ch. 3 L1 Set III`) when they should be graded separately.

## What loading does

- It **replaces each day the file names** (whatever was planned on that day is overwritten) and
  leaves every other day alone. Loading the same file twice leaves the same plan.
- It is **all or nothing**: a failure part-way leaves nothing half loaded.
- It first **previews**: the days it would fill, the days it cannot and why, problem lists worth a
  second look, counts that disagree with a source document, and work never assigned or never checked.
- A **gradebook that follows the plan** is brought up to date: each piece of homework with a day
  becomes an assignment out of 100, assigned and due on the plan's days (its `DUE` line, else the day
  it is checked), and each `TEST` line becomes a test out of 100. A `TEST` whose name has "prep" in it
  is a study session and is not graded; one with "final" in it goes in the Semester Final category;
  the same test written on two days is one assignment.

## Tools

```powershell
cd api
npm run plan:check -- ..\planning\work\my-plan.plan.json      # check a file, offline, no database
npm run plan:check -- file.plan.json --strict                  # exit code 1 on anything worth a look
npm run plan:ids -- file.plan.json                        # the assignment IDs the file will get (add --csv)
npm run plan:load  -- file.plan.json --class "Geometry"        # preview against a database
npm run plan:load  -- file.plan.json --class "Geometry" --write
npm run plan:export -- --class "Geometry" > geometry.plan.json # a database -> file
npm run plan:schema                                            # rewrite lesson-plan.schema.json
npm run plan:calendar                                          # rewrite planning/calendar-2026-27.json
```

On the site, the plan page has **Download…** (choose *Plan file*) and **Import plan file** (choose a
file, read the preview, press Load). The API is `GET /classes/:id/plan/export.json?from=&to=` and
`POST /classes/:id/plan/import` (`{ "file": {…}, "write": false }`; with `write: true` it loads).

## Changing the format

Version 1 accepts new optional fields without a new version. Anything that would make an old file
mean something different, or fail, is version 2, and the app should read both. The rules live in
one place, `api/src/lib/planFile.ts`; the schema, the checker, the importer and the exporter all use
it, and `planFile.test.ts` keeps the three example plans loadable.
