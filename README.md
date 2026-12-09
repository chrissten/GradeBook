# GradeBook

A gradebook for Duc in Altum Classical Academy, in the shape teachers already know
from SchoolCues — a module launcher, then a spreadsheet-style grid — but built
around the six things the school actually asked for:

1. **Preload assignments with weights** — categories and their weights, and a whole
   term of assignments, land in one action.
2. **Copy assignments between gradebooks** — from a template or from last year's
   class, with the due dates shifted onto this year's calendar.
3. **Bulk upload from a spreadsheet** — upload, read the preview, then commit.
4. **Custom codes, absent vs missing** — the school's own vocabulary, with
   *absent* and *missing* deliberately doing different things to an average.
5. **Mark pending** — work that is coming but has not arrived stays out of the
   average instead of being scored zero.
6. **Notify when something is pending** — an in-app queue and a digest email on a
   schedule each teacher sets.

Everything the web app does goes through the HTTP API, so a mobile app would
target the same endpoints with the same auth.

## Layout

```
api/    Fastify + TypeScript + Prisma API (the only thing that touches the database)
web/    React + Vite SPA, talking to that API over HTTP like a mobile app would
CHANGELOG.md  who asked for what, whether it is built, and whether they signed it off
docs/   SchoolCues reference notes, TODO.md — the feature to-do list, SSO.md —
        how another school app signs people in with their gradebook account, and
        LOGINS.md — the accounts that exist and how to manage them
```

The launcher's module icons in `web/public/icons/` are SchoolCues' own artwork,
taken from the saved copy of the school's portal so the tiles are recognisable to
somebody who has used theirs every morning. Each is a 101×78 image carrying its
block of colour and drop shadow, drawn on white and blended into the page with
`mix-blend-mode: multiply`. Swap them for Duc in Altum's own art when there is
some.

## Stack

- **API** — Fastify 5, TypeScript, Prisma 6, Postgres
- **Auth** — JWT access tokens (15m) + rotating refresh tokens stored hashed per device
- **Spreadsheets** — ExcelJS, for both the import and the prefilled download
- **Email** — Amazon SES from `no-reply@diaclassical.org`, only when `SEND_EMAIL=true`: otherwise the digest is logged
- **Hosting** — Railway, one service serving both the API and the built web app

## Where it is running

**https://gradebook.diaclassical.org** (also still reachable at
`gradebook-app-production.up.railway.app`) — Railway project `GradeBook`
(`3f2e56e3-c276-4c7a-a5c7-3f37c39a051c`), one service plus a Postgres. The custom
domain is a Route 53 CNAME in the `diaclassical.org` zone (`Z09675273QJKJXHA6RGLJ`,
AWS profile `DIA`) pointing at Railway, plus the `_railway-verify.gradebook` TXT record
Railway uses to prove ownership.

It is seeded with a demo school shaped like the real SchoolCues instance — the
same six subjects, the same Quarter 1 dates, five invented children per class —
so the two can be held up side by side. Sign in with a login ID (capitals don't matter):

| Role | Login ID | Password | Sees |
| --- | --- | --- | --- |
| Admin | `admin` | `gradebook123` | The whole school |
| Teacher | `teacher` | `gradebook123` | The six classes they teach |
| Parent | `parent` | `gradebook123` | The two Ward children |
| Student | `student` | `gradebook123` | Eleanor Ward's own classes |
| Teacher **and** parent | `teacherparent` | `gradebook123` | Science, which she teaches — and Beatrice, her daughter, who is in it |

**These are demo credentials on demo data. Change them before any real student
record goes near this.**

`SEED_DEMO=true` fills an empty deployment on boot and does nothing once a school
exists; it is set back to `false` now that it has run.

## Try it on this machine

```bash
npm install
npm run demo          # real Postgres, migrated and seeded, on http://localhost:3000
```

`npm run demo` runs an embedded Postgres under `api/.devdb` — nothing to install,
no Docker. Ctrl+C stops the app and the database together.

## Local development

```bash
npm install
cp api/.env.example api/.env      # then fill in DATABASE_URL and JWT_SECRET
npm run dev:api                   # API on :3000
npm run dev:web                   # app on :5173
```

- App: http://localhost:5173
- API: http://localhost:3000
- OpenAPI docs: http://localhost:3000/docs

**There are no default credentials.** An empty database takes its first account
through `POST /auth/register`, which creates the school, its grade codes, its
grading scale and its first administrator in one call. That administrator sets the
rest of the school up from the app itself:

1. **People → Students** — the children, as records. Most never sign in; a record
   has to outlive any login attached to it.
2. **People → Accounts** — a teacher, a parent, or a student login, each handed a
   login ID and a one-time password that has to be replaced at first sign-in. A
   parent sees nothing until a child is linked to them from the same screen.
3. **Classes → New class** — a subject one teacher meets, with the teachers who
   run it. Until somebody is on it, only administrators can see a class.
4. **The class → Enrol students** — which children are in it. A dropped child
   keeps every mark already given: the enrolment is marked dropped, never deleted.
5. **School Setup → Terms** — the grading periods grades live inside. Exactly one
   is current, and that is the one a new gradebook opens on.

After that a teacher makes the gradebook and starts marking.

`npm run prisma:seed --workspace api` loads a demo school — a term, two classes, ten
students, a weighted gradebook with a term of marks in every state, and a shared
template. It refuses to run against a database that already holds a school.

### Database changes

```bash
cd api
npx prisma migrate dev --name <change>   # create + apply a migration
npx prisma studio                        # browse data
npm test                                 # the grade engine's own tests
```

## How a grade is worked out

Marks are points, a code, or both (8/10 *and* Late). The calculation lives in
`api/src/lib/grades.ts` and has tests in `grades.test.ts`, because a wrong average
looks exactly like a right one.

- **Weighted categories** — each category holds a percentage of the final grade.
  Inside a category, an assignment's `weight` is relative: a 1.0 and a 3.0 count
  1:3 whatever their point values.
- **A category with nothing marked in it yet is left out**, and the remaining
  weights are scaled up. An early grade is then an honest reading of the work done
  so far rather than a term's worth of zeros.
- **Nothing is capped at 100.** A teacher can type 105 on a 100-point test, and an
  extra-credit assignment adds points without adding to the points possible, so a
  student can finish a category — or the term — above 100%.
- **Drafts and archived assignments count for nothing**; only `PUBLISHED` work does.
- **`dropLowest`** drops that many weakest results in a category before averaging.

## Codes: the school's vocabulary

Grade codes are data, not an enum, so a school can rename them or add its own. Each
has a *treatment*, which is what it does to an average. A new school starts with the
eight the school asked for; all are built in.

| Code     | Meaning                                                                 | Treatment  |
| -------- | ----------------------------------------------------------------------- | ---------- |
| **MWP**  | Missing work, student was **present** on campus. Carries a late penalty (10% by default). | `ZERO` |
| **MWA**  | Missing work, student was **absent** from campus. No late penalty.      | `ZERO`     |
| **MUR**  | Make-up required: missed a test, quiz or presentation due to an absence | `ZERO`     |
| **INC**  | Incomplete: the bulk was handed in but essential elements are missing   | `ZERO`     |
| **REDO** | Handed in but done incorrectly; must be redone for credit               | `ZERO`     |
| **ABS**  | Absent for work that does not need making up (e.g. participation)       | `EXCLUDED` |
| **GP**   | Grade pending: the teacher has the work and has not graded it yet       | `PENDING`  |
| **EX**   | Excused for extenuating circumstances, with admin approval              | `EXCLUDED` |

| Treatment  | Meaning                                                 |
| ---------- | ------------------------------------------------------- |
| `ZERO`     | Counts as zero — nothing earned until the student fixes it |
| `EXCLUDED` | Left out of the average entirely                        |
| `PENDING`  | Left out *and* tracked as unfinished business (the queue and digests) |

The distinction that matters: **absent** work (ABS, EX) leaves the average alone, while
**missing** work (MWP, MWA, MUR, INC, REDO) counts as a zero. A school can set ABS to
`PENDING` so every absence appears in the digests; the marks already recorded catch up
with the change.

**Late work.** When missing work comes in late, the teacher types the points it earned
with an **L** after them: `9L` (also `9 l`, `9 late`), in the grid or in a spreadsheet
upload. The mark is stored as 9 points flagged late (`Score.isLate`), shown as `9L` in
amber, and the school's **late penalty** comes off in the average: at 10%, 9L on a
10-point assignment counts as 8.1, which the cell's tooltip spells out. Typing a plain `9`
takes the flag off. The penalty is one school-wide percentage (`School.latePenaltyPercent`,
School Setup → Grade codes → Late work, `PUT /codes/late-penalty`), started from MWP's
penalty; changing it changes every late mark already given, because averages are worked
out afresh. A late flag and a code's own penalty never stack (`markPenalty` in
`grades.ts`). Families see "late" beside the points, reports and exports write `9 late`,
and the prefilled spreadsheet writes `9L` so it reads back in unchanged. Whether MWP or
MWA was on the cell before does not matter: the late mark replaces it.

**Upgrading an existing school.** Migration `20261107140000_revised_grade_codes` renames
the old built-ins in place, so no recorded mark moves: M to MWP, A to ABS, Ex to EX,
P to GP, I to INC. Two things do change: INC now counts as a zero (it used to wait
outside the average), and the old Late code is switched off rather than deleted — late
work is now points plus MWP. A school that already has a code of one of the new names
keeps its own.

A built-in code can be relabelled, recoloured or given a different treatment, but
never deleted: every mark ever recorded refers to it. A code that has never been
used is deleted outright; one that marks exist against is deactivated instead, so
it leaves the picker while the marks it explains stay readable.

A code's own `penaltyPercent` still applies when a mark carries points *and* that code
(marks from before the late flag); new late work uses the late flag instead.

## Excused work needs an administrator

**EX** is the one code a teacher cannot apply alone. It is flagged `requiresApproval`
(an administrator can set the same flag on any other code in School Setup).

- A **teacher** who types EX in the grid is asked for the extenuating circumstances,
  and a request is filed. The mark stays exactly as it was; the cell shows a dashed
  "EX?" so nobody mistakes it for a decision. Asking again for the same cell refreshes
  the request rather than adding a second.
- An **administrator** is notified in the app and decides on the **Excuses** screen:
  *Approve* turns the mark into EX (clearing any stray points, and recorded in the
  mark's history as theirs), *Deny* leaves the mark alone. Either way the teacher is
  notified, with the administrator's note.
- An **administrator's own EX** takes effect immediately; there is nobody to ask.
- A request is **cancelled automatically** if the mark is changed to something else
  while it waits, so approving it later cannot overwrite what the teacher entered since.
  A teacher can also withdraw their own request.
- It applies everywhere marks are written: the grid, "mark remaining", and spreadsheet
  import (an EX in an upload by a teacher becomes a request, and the count is reported).
- `GET /excuse-requests` lists everyone's for an administrator and a teacher's own for
  a teacher; `POST /excuse-requests/:id/approve | deny | cancel` decide them.

## Attendance

Five codes, fixed rather than editable (other features will lean on what they mean):

| Code    | Meaning            | On campus that day? |
| ------- | ------------------ | ------------------- |
| **P**   | Present            | yes |
| **T**   | Tardy              | yes |
| **A**   | Absent             | no  |
| **MDA** | Midday arrival     | yes |
| **MDD** | Midday departure   | yes |

- **Taken on campus days only** (Tuesday and Thursday): not on homeschool days, closures,
  training days or weekends (see "The school calendar").
- **One record per student per school day**, not per class: a midday arrival or
  departure is a fact about the child's day. Each record can carry a note.
- **Teachers** take the roll on the **Attendance** screen for any student they teach
  (all of them, or one class at a time); an **administrator** takes it for the whole
  school. Each tap saves at once, tapping the active code clears it, and "Mark the rest
  present" fills in whoever is left. Any past day can be edited; a day that has not
  happened yet is refused. "Today" is read on the school's clock (its timezone), not
  the server's.
- **Parents and students** see the last two months for their own children, read-only.
  Nobody else's child is reachable: the API checks the link on every request.
- `GET /attendance?date=&classId=` is the roll, `PUT /attendance` records a day (a
  `status` of null clears), `GET /attendance/students/:id?from=&to=` is one student's
  history with counts. `wasOnCampus()` in `api/src/lib/attendance.ts` is the question
  missing work will turn on (MWP present vs MWA absent): only A means "not here".

## The school calendar

Duc in Altum is on campus **Tuesday and Thursday**, for every class, and works at home the
other three weekdays. The **Calendar** tab says which is which for any date, and is what
lesson plans and homework due dates will be laid against. It is the printed academic
calendar (the PDF on diaclassical.org) as data.

- A **school year** has a first and last day (the first and last day of classes) and its
  campus weekdays (Tuesday/Thursday). Every other weekday between the two is a
  **homeschool day**. This is separate from a **term** (a grading period): the two do not
  have to line up.
- **Calendar entries** are what differs from that pattern, each with a name and a date
  range, and there are two kinds. **Closed**: a holiday, a break or a major Catholic feast
  (the school closes for them, such as 8 December); no lessons, nothing due. **Teacher
  training day**: no classes either, and not a holiday. **Closed days are not made up**, and
  no class meets on any day but the campus days, so nothing moves a lesson to another day.
- A date resolves to **on campus, homeschool, closed, teacher training day** or **no
  school** (weekends, and weekdays outside the year). A closure beats a training day, and
  only applies to weekdays; the narrower of two overlapping entries wins. Weeks are Sunday
  to Saturday and numbered from 1 across the year, skipping weeks with no lessons, exactly
  as the "Week" column on the printed calendar.
- **Attendance is taken on campus days only.** The roll refuses to record a status on a
  closure, a teacher training day, a homeschool day (Monday, Wednesday, Friday) or a weekend
  inside the year (clearing a mark that was made earlier still works), and shows a notice
  instead. A date the calendar does not cover, such as a school with no year entered yet or
  a weekday outside the year, is not blocked.
- **Everyone signed in can read the calendar**, parents and students included; only an
  **administrator** changes it. "Start from the printed 2026-27 calendar" enters the year,
  its eight closures and its two teacher training days in one click, and the demo seed does
  the same. Both training days (13 August, 21 May) fall outside the year: classes run
  Tuesday 18 August to Thursday 20 May.
- `api/src/lib/calendar.ts` is all of the logic and touches no database;
  `calendar.test.ts` replays every one of the 303 date cells of the printed calendar
  (read off the PDF) and its 33 week numbers against it, and checks the printed totals
  (64 days on campus, 94 at home).
- Routes: `GET /calendar/years`, `POST /calendar/years` (or `{ template: "dia-2026-27" }`),
  `PATCH` and `DELETE /calendar/years/:id`, `POST /calendar/years/:id/entries`,
  `PATCH` and `DELETE /calendar/entries/:id`, and
  `GET /calendar/years/:id/days?from=&to=` for what each date is. `GET /attendance` also
  returns `noAttendance` (the closure's name, "Homeschool day" or "Weekend") for a day
  when attendance is not taken.
- Only 8 December and the training days are named by the school. The other closures'
  names (Labor Day, Fall Break...) are the usual ones for those dates, since the printed
  calendar colours them but does not name them: rename any that are wrong.

## Lesson plans

Each class has a **lesson plan**, a week at a time, on **Classes → (a class) → Lesson plan**.
It is laid against the school calendar: the calendar says whether a date is on campus, at
home or closed, and the plan says what the class does on it. The shape comes from the two
plans the school already writes in Word (Introductory Physics and Algebra 2).

- **A day is a short list of lines.** Class days hold a topic, an activity (a lab, memory
  work, a discussion) or a test; days at home hold reading, review, writing, preparation and
  work to do. A **Note** is a plain line. Each line can carry notes underneath it ("Check your
  answers and make corrections"), and each teacher keeps a list of **saved sentences** to add
  with one click (copied into the line, so changing one later changes nothing already planned).
- **Only a lesson day takes a plan.** A closure, a teacher training day, a weekend and a date
  outside any school year are refused, so the plan can never disagree with the calendar. A
  lesson day the class does not meet (a final-exam day) is marked **The class does not meet
  this day**, with the reason.
- **A piece of work is named once** and comes round again as a check or a due date.
  "Complete: Lesson 2.6 Exercises" (with its problem list, `1, 3, 5, 9-21`) on Monday, and
  "Independent work check" or "Due" for the same work on Tuesday. The size, "(22 exercises)", is
  **counted from the problem list, never typed**, so a check cannot disagree with the list it
  checks. Work assigned in parts (`#1-4` Friday, `#5-8` Monday) adds up across them; a check
  that covers only some of it says which (`6-10`). Problem lists are read as the plans write
  them (`1,  3,  5`, `1 - 10`, `#1-5`, `pp. 105 - 106, #1-2`); page references are ignored; text
  that is not numbers ("first half") is shown, not counted. A range can say **odds** or
  **evens**, before or after it, and mix with single problems: `3-37 odds, 39, 41, 45` is
  twenty-one problems (also `odd 3-37`, `3-37 every odd`, `3-37 EO`). A range whose end is the
  wrong parity (`2-38 odds`) still counts the odd ones and says so under the line. A
  **semicolon** separates sets that are each numbered from their own start, so
  `1-10; 1-25 odds` is twenty-three problems.
- **Typos are flagged, not hidden.** A number written twice, or one that steps backwards
  (`29, 21, 33` for 31), is shown under the line as "Check the problem list". The list still counts.
- **Who sees and changes it.** A week of a plan is a **draft until it is published**. Drafts are read
  by the class's teachers and by **administrators** (who can look over a proposed plan before it
  goes out), and by nobody else; a **published** week is read by anyone with access to the class,
  including a family with a child in it. A family sees a draft week as its calendar (on campus, at
  home) with no lines, and its Word and plan-file downloads leave drafts out. Only the class's
  teachers and administrators change a plan or publish it. The plan page shows each week's state
  with **Publish this week** / **Unpublish this week** and **Publish everything through this
  week** (`POST /classes/:id/plan/publication`); an edit to a published week is live; **Classes**
  lists "Lesson plans waiting to be published" (`GET /plans/awaiting`: every class for an
  administrator, a teacher's own for a teacher). Loading a plan file does not change which weeks
  are published, and its preview says how many of the days are in published weeks.
- **Lesson plans for families and students.** **Lesson plans** (a tab for a parent or a student; a
  button on a teacher-parent's **Parents View**) shows a child's classes a week at a time: each
  day, what kind of day it is, and per class what to do at home and what is checked or handed in
  on campus. A parent has a picker for **their own children** (never another family's); a student
  sees **only themselves**, not a sibling (`GET /family/children`,
  `GET /family/students/:id/plan?from=&to=`, which refuses any child not linked to the account).
  Only **published** weeks carry any lines; a draft week shows the calendar and "Not published
  yet: <classes>". Visibility is decided **per class, not per role**: an administrator, and a
  teacher in a class **they teach**, see every draft there (marked "Draft — families cannot see
  this yet"); in any other class a teacher who is also a parent gets the parent view, drafts
  hidden, like any other parent (`worksOnSection` in `access.ts`). `?date=` opens a week.
- **To do.** A **To do** tab for parents and students lists what each child has to do, across all their
  classes, day by day (`GET /family/todo?from=&to=`, at most a month): a parent gets a list for each of
  their children, a student only their own. It is drawn from published plans only. Homework is listed on
  the day it is checked or handed in, with the day it was set; work that is never checked is listed on
  the day it is assigned; tests, and the reading, writing, preparing and reviewing a teacher lists for a
  day, are on their own days. Class topics and activities are not (they live on the plan). Each piece of
  homework and each test shows where the child stands, from the gradebook assignment the plan made for it
  and the homework dropbox: **Graded** (the mark, only once the teacher publishes the class's grades; it
  opens the child's marks), **Marked** missing or to redo, **Handed in**, or, once its day has passed,
  **Not handed in** / **No mark yet**. Work from the last four weeks that is still not in is listed first,
  under **Still to hand in**, with a link to the dropbox.
- **Plan-made assignments follow the plan's publication.** An assignment a gradebook made from the
  plan is held back from families (`Assignment.hiddenByPlan`) until the plan week that first shows
  it (its assigned day, or its due day if earlier) is published, so a published gradebook never shows
  work from a plan nobody has released. Publishing or withdrawing a week updates the flag at once;
  it applies in the family's grid, class page, assignment list, special-marks report, missing-work
  alerts and the homework dropbox (`lib/visibility.ts`), and never to a teacher or an administrator.
  Hand-made assignments are unaffected.
- `api/src/lib/plans.ts` holds the logic (problem lists, sizes, checking a day) and
  `plans.test.ts` tests it on lines copied from the two plans; `lib/planDb.ts` loads and saves;
  `routes/plans.ts` is the API: `GET /classes/:id/plan?from=&to=`,
  `PUT /classes/:id/plan/days/:date` (the whole day at once),
  `GET /classes/:id/plan/work`, `GET` and `PATCH /classes/:id/plan/work/:workId` (one work set with every line that
  mentions it; rename it everywhere, change the problems on any of its lines, move a line to another
  lesson day, or add an assigned or due line, all or nothing),
  `GET` and `PUT /plan/snippets`.
- **The gradebook fills itself from the plan.** A class's gradebook can *follow its lesson
  plan* (a box on **New gradebook** and on the gradebook's **Set up**). Every piece of homework
  that is on a day becomes an assignment **out of 100**, assigned and due on the plan's days (the
  "Due" line, or else the day it is checked), and every **Test** line becomes a test out of 100
  (a study session with "prep" in its name is not graded; a test written on two days is one
  assignment). A new gradebook starts with Homework 20%, Tests & Quizzes 60%, Class
  Participation 10% and Semester Final 10%, changed per class in **Set up**, where each
  category also says which plan lines feed it (homework, tests, the final, or nothing: filled by
  hand). A gradebook with a term takes only what falls in the term, so a fall and a spring
  gradebook split the year. It stays in step: saving the plan, or editing a work from its list,
  updates the gradebook. **The plan owns the name and dates; the gradebook owns the grading**
  (points, weight, category, status, marks), and anything added by hand (quizzes, participation)
  is left alone. Work taken out of the plan is removed from the gradebook if unmarked and kept
  as an ordinary assignment if it holds marks; a plan-made assignment cannot be deleted in the
  gradebook (archive it, or take the work out of the plan). **Edit** on an assignment (its row in
  Set up or its column in the grid) opens the assignment editor; for a plan-made one the name and
  dates are shown but changed in the plan, with a link there, and the plan's work popup links back
  ("In the gradebook"). **Update from lesson plan** on Set up
  runs it by hand (`POST /gradebooks/:id/sync-plan`); `api/src/lib/planGradebook.ts` and its test
  are the rules.
- **Download as Word.** The plan page's **Download Word** button gives a `.docx` to hand to
  students and families: the week on screen, a stretch of weeks, or the whole school year. One
  landscape page per week, Monday to Friday, each day headed with its date and whether it is on
  campus, at home or closed (closures show their name, in red). Lines read exactly as on screen
  ("Complete: Ch. 3 L3 — 1, 3, 5 … (27 exercises)", "Independent work check: Ch. 3 L2 (36
  exercises)"), with their notes; the editor's typo warnings are left out. A week with no lesson
  day, or nothing planned yet, is left out, and asking for a range with nothing in it is a 400
  with a plain message. A range is widened to whole weeks. The file names the school, the class,
  its teachers and the day it was made ("Lesson plan as of Nov 24, 2026"), because a plan changes.
  `GET /classes/:id/plan/export.docx?from=&to=` is open to anyone who can read the class's plan;
  `lib/planDocx.ts` builds the file (with the `docx` library) from the same data the screen reads,
  and `planDocx.test.ts` tests it, reading the file back out of its zip. Word's own "Save as PDF"
  makes a PDF.
- **The plan file.** A class's plan is also a plain JSON file, the **lesson plan file**
  (`docs/plan-format/README.md`, with a JSON Schema beside it): days, each with lines, work named
  by title. The plan page's **Download… → Plan file** writes it
  (`GET /classes/:id/plan/export.json?from=&to=`), and **Import plan file** loads one: choose the
  file, read the preview (days it fills, days it cannot and why, problem lists worth a second
  look, counts that disagree with a source document, work never assigned or never checked), then
  Load (`POST /classes/:id/plan/import`, `write: false` previews). Loading replaces the days the
  file names, all or nothing, leaves other days alone, and brings a gradebook that follows the plan
  up to date. So a plan can go app → file → edited outside the app, or talked over with an
  assistant → file → app. `api/src/lib/planFile.ts` holds the rules (and `planFile.test.ts` keeps
  the three example plans loadable); `npm run plan:check -- file.plan.json` checks a file
  offline against the printed calendar, with no database.
- **Planning away from the app.** `planning/` is a kit for working out plans without touching the
  running app: a brief for an assistant (`CLAUDE.md`, loaded when a session starts in that
  folder), how the three fall plans read (`conventions.md`), the calendar week by week, a blank
  template, the three fall plans as examples, and `work/` (ignored by git) for drafts and for
  other teachers' plans. See `planning/README.md`.
- **Loading the plans already written in Word and Excel.** `api/scripts/plans/extract_plan.py`
  reads one of the three plans the school has (Physics and Algebra 2 in Word, Geometry in Excel;
  `pip install python-docx openpyxl`) into a plan file, and `api/scripts/load-plan.ts` (or
  `npm run plan:load`) loads that into a class. It is a dry
  run unless you pass `--write`, tells you which database it is using, and refuses to write to
  one that is not on this machine without `--allow-remote`. The dry run reports counts that
  disagree with the document and problem lists worth a second look.
- **Geometry's spreadsheet** has its own quirks, handled by the `geometry` layout: Set III
  problems are numbered from 1 again, so each lesson's Set III is its own piece of work ("Ch. 3
  L2 Set III"); "EO" (every odd) with a range is written out so it can be counted, and without
  one it stays text, with the document's count kept as a note on the check.

```powershell
python api/scripts/plans/extract_plan.py physics "Introductory Physics - Mr Stehno.docx" physics.json
python api/scripts/plans/extract_plan.py geometry "Math - Geometry Lesson Plans.xlsx" geometry.json
npx tsx api/scripts/load-plan.ts physics.json --class "Introductory Physics"          # a dry run
npx tsx api/scripts/load-plan.ts physics.json --class "Introductory Physics" --write
```

## Assignment IDs

Every piece of homework in every class has one **ID**, which is how the lesson plan, the gradebook,
the homework dropbox and the folders of scans on a teacher's computer talk about the same thing:

```
2627_Alg2_5.1_Exercises
^^^^ ^^^^ ^^^^^^^^^^^^^
year class assignment
```

- **Year** is the school year, July to June (`2627` is 2026-27). **Class** is the class's
  *Assignment ID prefix* (Classes → the class → Edit), worked out from its name the first time it
  is needed ("Algebra II" is `Alg2`, "Geometry" `Geom`, "Introductory Physics" `Phys`) and kept.
  **Assignment** comes from the work's title: the chapter and lesson numbers are kept ("Ch. 7 L1"
  and "Chapter 7. Lesson 7.1" are both `7.1`), page references are dropped, and the rest of the
  words are joined with underscores. If two titles boil down to the same words the second gets
  `_2`. The rules and their tests are `api/src/lib/assignmentCode.ts` and its test.
- **Made once, then kept.** A piece of plan work gets its ID the first time a plan names it; an
  assignment typed into the gradebook gets one when it is made. Renaming the work or assignment
  later does **not** change the ID, because files are already filed under it. A teacher can change
  one (the work's edit dialog on the plan page, *Assignment ID*), and the gradebook follows; work
  already filed under the old ID is not moved. Anything that existed before IDs did is given one
  when the server starts (`backfillAssignmentCodes`, safe to repeat).
- **Where it is stored.** `PlanWork.code` (unique in the class), `Assignment.code` (the plan's, for
  work the plan made; unique in a gradebook), `CourseSection.idCode`, and on each hand-in
  `DropboxSubmission.assignmentCode`, which is kept even if the assignment is later deleted.
- **Where it shows, and where it never does.** Teachers and administrators see it after each piece
  of work on the plan page, in the **Work in this class** list, in the assignment editor, on the
  Homework screen and in the dropbox email, and in the Word copy of the plan (`[2627_Alg2_5.1_Exercises]`
  after the work, with "Teacher copy" in the footer; the download dialog has *Show assignment IDs*,
  ticked, and `?ids=0` leaves them off a copy to hand out). **Students and families never receive
  it**: `loadPlan` returns no ID unless the caller asks for one, only the staff plan screens ask,
  and the public dropbox page lists assignments by name and date only.
- **Offline.** `npm run plan:ids -- file.plan.json` (add `--csv`, or `--class Alg2` to use another
  class part) lists the IDs a plan file will get when it is imported, with assigned and due days.
  It uses the same rules as the app, so it agrees until somebody changes an ID in the app; the app
  is the record.

## Reports

The **Reports** screen (and a spreadsheet of each) for everyone, scoped to what the
account may see; the finders live in `api/src/lib/reportData.ts`, so an export can never
reach further than the screen.

| Report | Who | What it shows |
| ------ | --- | ------------- |
| **Gradebook report**, per student | Parent, student | Every class's assignments with date, grade, code and the teacher's remark; the average by the class's weights; the assignments that have no grade entry yet. Published gradebooks, own children only. |
| **Special marks** | Parent, student | MWP, MWA, MUR, INC and REDO combined, own children. |
| **Class gradebook** | Teacher | Every assignment for every student (date, grade, code, remark), each student's average, and the class average on each assignment. |
| **Not graded yet** | Teacher | Assignments with no grade entry, with the students who have none. Work not yet due is left out unless asked for. |
| **Special marks** | Teacher | MWP, MWA and MUR by default (INC and REDO on request), for their own classes, grouped by class, student or teacher. |
| All of the above | Administrator | The whole school: every student, class and teacher. |

- `GET /reports/special-marks`, `/reports/ungraded`, `/reports/gradebooks/:id/report`
  and `/reports/students/:id/gradebook` are the JSON; add `.xlsx` for the file.
- Assignment averages count numbers and zero-codes, as the grid does; late penalties
  are not applied to them.
- A student's report never carries classmates' averages.

## Notifications

Beyond the pending digest, three messages (each an in-app notification, plus an email
unless the person turned email off; the email is sent through Amazon SES from `no-reply@diaclassical.org`, and only when `SEND_EMAIL=true`, otherwise it is logged instead).
The scheduler (`ENABLE_SCHEDULER=true`) checks the school's clock every hour.

- **Parent alert.** When a teacher marks work MWP, MWA, MUR, INC or REDO, each guardian
  who can view grades is told, once per mark and code (one email per parent per save).
  Only for **published** gradebooks, only for **typed-in** marks (an import or copy would
  email a whole term at once), and a parent can opt out in Settings.
- **Weekly progress report.** Friday 16:00 school time to the parents of students in
  classes that send one (a checkbox on the class). One email per parent covering each
  child and class: the average, what is missing or to redo, what is waiting to be
  graded, and what has no grade yet. Published gradebooks of the current term.
- **Teacher follow-up list.** Monday and Wednesday at 12:00 school time, every
  MWP, MWA, MUR, INC and REDO in the teacher's own classes, so Tuesday and Thursday can
  go on collecting it. A teacher can switch it off in Settings.
- **Lesson plan published or changed.** A parent or a student is told when a week of a class's plan
  is published, or when a day of an already-published week is edited: one notice per person per
  class (an email covering all their classes), naming the class and the days. Saving a plan only
  *records* the change (`PlanChange`); a sweep every five minutes sends it once the class has been
  quiet for **ten minutes**, so a dozen saves are one message. Nothing is said about a draft week, a
  week withdrawn before anyone was told, or a save that changed nothing; teachers and administrators
  are never told (they read the live plan). A teacher who is also a parent is told about the classes
  they do not teach. In the app it shows as **What changed** on the family home, To do and Lesson plans
  screens. Switch it off in Settings ("Tell me when a lesson plan is published or changed").
  `POST /classes/:id/plan/notify` sends whatever is waiting for a class straight away.
- The times are constants in `api/src/lib/alerts.ts` (`FOLLOW_UP_SLOTS`,
  `WEEKLY_REPORT_SLOT`). To check a message without waiting:
  `POST /notifications/send-follow-up-digest` (your own) and
  `POST /notifications/send-weekly-reports` (admin; name one parent with `guardianId`,
  or `all: true` to send to every parent).

## Pending, and being told about it

Two different things wait, and the queue holds both.

**A whole assignment** can be marked *handed in, not marked yet* — the pile on the
desk. It stamps `pendingSince` on the assignment, and it is the teacher's own
follow-up: nothing is recorded against anybody, so no average moves either way,
but the column shows it in the grid, families are told their work arrived instead
of looking at an empty cell, and it sits in the queue until it is marked. It
clears itself the moment every student in the class has a mark on it — however
the marks arrive, typed, filled down or uploaded — or by hand from the grid or the
queue.

**One student's mark** can be pending too, through a grade code whose treatment is
`PENDING`: that one is about a single piece of work, and it stays out of the
average until it arrives. Marking it sets `isPending` on the score and stamps
`pendingSince`. Both are denormalised from the code deliberately: the follow-up
queue is then one indexed read rather than a join across every mark in the school.

- `GET /pending` is the teacher's queue across every class they teach, oldest
  first, in both halves — `assignments` and `items`.
- An hourly sweep (`ENABLE_SCHEDULER=true`) works out whose digest is due this
  hour, in the school's timezone, and raises one notification per teacher per day —
  keyed so a redeploy or a retry cannot send the same nag twice.
- Each teacher sets the frequency, the hour, and how long a mark may sit before it
  is worth a nudge. `POST /notifications/send-pending-digest` forces their own
  digest immediately, which is how you check the settings without waiting.

With `SEND_EMAIL` not set to `true` the email is written to the log instead of sent, so
a development run never mails a parent and a misconfigured deploy fails loudly.

## One gradebook per class, for the whole year

A class runs for the whole school year, so it has **one gradebook**, not one per term. The
Classes screen shows one tile per class, and the tile opens that gradebook. A week, a quarter, a
semester or the whole year is a way of *looking at* it, chosen with the **Week / Quarter /
Semester / Whole year** buttons on the gradebook and on the lesson plan.

- The filter works on the date the work is **due**. The gradebook grid shows only that work, and
  the grades add up over just that work (a quarter's grade, a semester's grade, the year's).
  Work with no due date shows only under "Whole year". The API takes `?from=YYYY-MM-DD&to=YYYY-MM-DD`
  on `GET /gradebooks/:id/grid`.
- **Which quarters and semesters exist** comes from Settings → Terms (an administrator adds them,
  with their dates). A term is a quarter or a semester by its name (or, failing that, by how long it
  runs). A term is only a set of dates now: it no longer owns a gradebook.
- The lesson plan has the same four buttons. A week shows the day cards with the previous / next
  buttons; a quarter, a semester or the year lists every week in it, each under its own heading. The
  "Work in this class" list follows the choice too.
- A report, a family screen or an export "for a term" finds the year-long gradebook and narrows it
  to the term's dates (`api/src/lib/period.ts`), so those still work.
- A class cannot be given a second gradebook (the API refuses it). A **template** is unaffected.
- A class set up with a Fall and a Spring gradebook is folded into one by
  `npm run gradebooks:merge` in `api/` (it only reports until `--write` is added; `--class "Name"`
  does one class). The gradebook with the most work is kept, and its assignments, marks, final
  grades and import history move into it. A category the kept one lacks comes across with no
  weight, so nobody's grade moves until the teacher gives it one. The emptied gradebooks are
  deleted. A class with a single gradebook is left alone.

## Preloading and copying

A **template is a gradebook** with `isTemplate` set: categories and assignments,
no class, no students. That makes "preload from a template" and "copy last year's
class in" the same code path (`api/src/lib/copy.ts`), and lets any gradebook be
saved as a template.

- Categories match **by name**, which is what a teacher means by "the same
  category".
- **MERGE** adds what is missing and leaves the rest alone. **REPLACE** clears the
  target first and is refused once any mark exists, because deleting an assignment
  takes its scores with it.
- `shiftDueDatesByDays` moves a whole calendar forward a year.
- **Marks are never copied.** A grade belongs to the student who earned it, in the
  class where they earned it.

An admin can mark a template `isShared`, which offers it to every teacher in the
school.

## Spreadsheet import

Uploading never writes a mark. The file is parsed, every row matched against the
roster and every column against the assignments, and the whole thing is handed
back as a preview to approve — a mis-aligned column quietly overwriting a term of
grades is the failure this design is built against.

- The first column identifies the student: student number, `Last, First`, or
  `First Last`. An ambiguous name matches **nothing** rather than the wrong child.
- Every other column header is matched to an assignment by name. A column that
  matches nothing is reported, never guessed at.
- A cell holds points or a grade code. **A blank cell is left alone** (a gap
  usually means "I did not grade that one"); a dash clears the mark.
- A mark above the points possible is accepted and flagged in the preview as
  possible extra credit.
- `GET /gradebooks/:id/imports/template.xlsx` downloads the class already laid
  out — roster down the side, assignments across the top, existing marks in the
  cells. Its "Points possible" legend row is ignored on the way back in.

The approved rows are stored, so the commit applies exactly what was approved
rather than re-reading a file that may have changed underneath it.

## Login IDs and emails

Everyone signs in with a **login ID**, which is separate from their **email**. The
ID is lower-case, unique, and compared case-insensitively (a phone capitalising the
first letter must not lock anyone out); the email is only where we reach them, and
is not unique, because two parents can share an address. An administrator can change
either one from **People → Edit** and nothing else moves: every record points at the
account's own id, not at its email or login ID, so changing an address never breaks
a login. Changing the *login ID* is the one edit that needs the person told.

Existing accounts were given an ID from the part of their email before the `@`
(`jane.smith@school.org` → `jane.smith`; a second `jane.smith@other.org` keeps its
whole email as its ID until an admin shortens it), and anyone can still type their
email into the sign-in box while it belongs to them alone. `POST /auth/login` takes
`username`; the older `email` field is still accepted in its place.

## Sign-in for the school's other apps

The gradebook is also an **OpenID Connect provider**, so other Duc in Altum apps (the
photo album first) can sign people in with their gradebook account instead of keeping
logins of their own. Administrators register an app under **Apps**; the app then
sends people to `/authorize`, gets a one-time code back, and swaps it for a signed ID
token naming them (authorization-code flow with PKCE, RS256, key published at
`/.well-known/jwks.json`). An app's tokens are separate from the gradebook's own and
cannot call its API.

**How to build an app against it: [docs/SSO.md](docs/SSO.md)**, with a complete working
client in [docs/examples/sso-client.mjs](docs/examples/sso-client.mjs).

Code: `api/src/lib/oidc.ts` (key, tokens, claims), `api/src/routes/oauth.ts` (the
endpoints), `api/src/routes/oauthClients.ts` (the admin API), `web/src/pages/Authorize.tsx`
and `ConnectedApps.tsx`. Needs `OIDC_SIGNING_KEY` set (see SSO.md); the issuer is
`APP_URL`, which apps compare against every token, so do not change it casually.

## Who can see what

Four layers of account, each a strictly smaller window on the school than the one
above it:

| Role      | Sees                                                                                 | Writes                                  |
| --------- | ------------------------------------------------------------------------------------ | --------------------------------------- |
| `ADMIN`   | Everything in their school: people, students, classes, terms, codes, every gradebook   | Anything, plus the school's own setup    |
| `TEACHER` | Only the classes they are assigned to, plus shared templates and the ones they made    | Marks in their own classes               |
| `PARENT`  | Only the children they are a guardian of, in classes whose teacher has published       | Nothing                                 |
| `STUDENT` | Only their own classes, on the same published-only terms                               | Nothing                                 |

The decisions live in one file, `api/src/lib/access.ts`, and every route asks it
rather than re-deciding: `requireAdmin`, `requireStaff`, `requireGradebook`,
`requireSection`, `studentIdsForFamily`. An unrecognised case falls through to a
refusal rather than to a wider view.

Every record hangs off exactly one school, so a query that forgets the school
filter fails closed rather than leaking across schools.

Some consequences worth stating, because they are the ones that would otherwise
be found by accident:

- **A family sees a lesson plan only once its week is published**, and a plan-made
  assignment only once its plan week is too. Whether someone sees drafts depends on the
  class: administrators everywhere, teachers in the classes they teach, nobody else, so a
  teacher who is also a parent sees the parent view in a class where they only have a child.
- **A family sees a gradebook only once `publishGrades` is on** *and* one of their
  children is enrolled in it, and never a draft assignment.
- **The grid a family loads holds their own children's rows and no others.** Being
  let into a published gradebook is not permission to read the class's marks.
- **A student login is bound to one student record** at creation and cannot be
  moved to another role afterwards; it resolves to exactly one child, so a student
  cannot see a sibling.
- **Guardian and grade-viewer are separate flags**, so a contact-only guardian gets
  nothing.
- **The staff room is staff-only**: the account directory, the pending queue, a
  mark's change history, the class's final grades and the prefilled spreadsheet
  are refused to a family account outright.
- **A teacher's own template is theirs.** An admin sharing it hands it to the whole
  staff room and takes editing of it back to admins; until then no colleague can
  read it.
- **An admin cannot deactivate or demote themselves**, so the way back into the
  school's settings stays open.
- **A teacher can be a parent too.** Role is the job somebody does; guardianship
  is whose parent they are, and in a school this size plenty of the staff room is
  both. Linking a child to a teacher's account gives them a Parents View tab
  beside their classes — their own children, on the same published-only terms as
  any other parent — and changes nothing about what they see as staff. Only a
  student login cannot be a guardian.

Accounts are handed out from **People** (admin only), which lists what each kind of
account sees, creates one with a one-time password, links parents to children, and
deactivates an account — which signs it out everywhere at once. Its **Students**
half holds the children themselves. The two links that decide what a teacher and a
family can reach are made on the class: **Teachers** and **Roster**, both on the
class page.

Every change to a mark writes a `ScoreEvent` — who, when, from what, to what, and
whether it came from the grid, an import or a copy. A grade that changed after a
report card went home is a question somebody eventually asks.

## Reports

Exports are spreadsheets, because the school already lives in them and the import
path speaks the same format. Each one is scoped exactly like the screen it comes
from — an export is not a way around who may see what.

| Report | Who | What is in it |
| --- | --- | --- |
| `GET /reports/gradebooks/:id/grades.xlsx` | The teachers of that class, and admins | The grid as it is on screen, the category breakdown behind every grade, and the final grades with their remarks — three sheets |
| `GET /reports/students/:id/transcript.xlsx` | Admins; a family for their own child | Every class the student has been in and every mark in it, with the final grades. A family's copy holds published gradebooks only, and released remarks only |
| `GET /reports/students.xlsx` | Admins | The whole roll with guardians, logins and classes, plus a sheet of the classes and who teaches them |

In the app: **Export grades** on a gradebook (and on each row of a class page),
**Transcript** and **Export roster** under People → Students, and a parent's own
**Download grade report** on their family page.

## Notes about students

Staff keep private notes on a student, including a record of a conversation with the student
or a parent (type, who it was with, the day it happened). Open a student from a class roster
(or **People → Students → Notes**).

- **Who reads what.** A note is private to its author. An administrator reads every note. A
  teacher reads other staff's notes only if an administrator switches that on under **School Setup → Notes
  about students** (two switches: other teachers' notes, administrators' notes), and then only for
  students in the teacher's own classes. Both default to off.
- **Who writes.** An administrator about anyone; a teacher about a student currently in one of
  their classes. Only the author edits a note. The author or an administrator removes one.
- **Never visible to families.** Students and parents have no route to a note, and notes are not
  in any report, transcript or sign-in claim. `lib/notes.ts` holds every rule, and a test fails if
  any other source file touches the notes tables.
- **Audit trail.** Removing a note hides it rather than erasing it. An administrator can show
  removed notes and open a note's history: who wrote, edited and removed it, and what it said before.

## Phone app: daily participation

`mobile/` is a teacher's Android app (Expo, built locally the way FamilyHub's is; see
`mobile/INSTALL.md`). Open a class, pick the day, and tap each student: **4 Excellent,
3 Good, 2 Fair, 1 Weak, 0 None**, or **ABS**. A remark can be added from a list of one-tap
comments each teacher edits for themselves. "Everyone else: Good" fills the unmarked.

It is built on the grade engine rather than beside it. Each class day is one assignment
(*Participation · Mon Nov 9*, worth 4 points) in a category named **Participation**, so
weighting, the family view and reports need no special cases. ABS is the ordinary ABS code, which
leaves the average alone. The class needs a gradebook with a Participation category (the
app says so when it doesn't, and creates nothing itself). A remark is the mark's comment, so
a family who can see the gradebook can see it. API: `api/src/routes/participation.ts`.

## Class resources

Each class has a **Resources** card: links and uploaded documents (PDF, Word, Excel,
PowerPoint, images, up to 25 MB). A teacher of the class, or an administrator, adds,
reorders, hides and removes them. A student, or a parent of a child in the class, sees the ones
marked *Shared* on the class page (the family class screen), and a class that takes
homework through the dropbox also shows the link to hand it in. Files live in the same private
bucket as the dropbox under `resources/<class id>/`, and are opened through a ten-minute signed
link, never a public URL. Only plain `http(s)` addresses are accepted as links, and the file
type is taken from the extension, never from the browser (HTML and SVG are refused).

## Homework dropbox

A public page at **`/dropbox`** — no login — also reachable as
**https://dropbox.gradebook.diaclassical.org** (on that hostname the front page *is*
the upload page; it is a second Railway custom domain on the same service, with its own
Route 53 CNAME and `_railway-verify.dropbox.gradebook` TXT record) — where a student picks a class, enters
their name (and optionally the assignment), adds photos / PDFs / documents, and
sends them. The files go to a private S3 bucket and the class's instructor is
emailed through SES with a download link for each file (links last 7 days; the
files stay in the bucket). It is a single static file, `api/public/dropbox.html`,
and its only API calls are the two public ones below, which touch nothing but their
own tables.

The assignment list on that page is the class's **published work that has been assigned** (not a
test or a final), newest due date first. Work the lesson plan made is on the list as soon as its
assigned day has come, even if that plan week has not been published to families yet; work assigned
for a later day, or on no day, waits for the plan to be published. A class with nothing to pick falls
back to a free-text box, which cannot be matched to the gradebook.

A teacher is named on the dropbox, on the family screens and in plan emails and reports by the
**Title** on their account (People → Edit): "Mr" shows as "Mr Stehno"; with no title it is the full
name (`api/src/lib/teacherName.ts`).

| Endpoint | Purpose |
| --- | --- |
| `GET /api/v1/dropbox/classes` | The class dropdown: id, class name, teacher names, the class's published assignments, and a form token. Never an email. |
| `POST /api/v1/dropbox/submissions` | Multipart, with the `X-Dropbox-Token` header: `classId`, `studentName`, optional `assignmentId` (from the list) or `assignment` (free text), optional `note`, then one or more `files`. |

- **Classes come from the gradebook.** Switch on **Accepts homework through the
  dropbox** in a class's Edit dialog (administrators; off by default) and the class
  appears in the dropdown. The student then picks one of its *published* assignments
  (newest due date first) or "Something else…" and types a name. The page only ever
  receives class names, teacher names and assignment names and due dates — no
  emails, rosters or scores.
- **What a hand-in does in the gradebook.** The submission is linked to the class and
  the assignment; the assignment is flagged *handed in, not marked yet* (the same
  flag as the **Handed in** button, so it joins the Pending queue and families see the
  work arrived — set even if it was already marked, since a late hand-in needs a second
  look); the gradebook column shows "N in the dropbox", linking to the Homework screen
  filtered to that assignment.
- **Which students, in the grid.** A hand-in matched to a child on the class list (the
  dropbox's exact-name match, or a teacher's hand-in for a student) marks that child's cell:
  an empty cell reads **in** with a teal corner flag, the column says "N handed in · not
  marked" (hover for the names), and a chip under the student's name counts their waiting
  work. Hover a cell for when it came in. A cell that already has a mark gets the flag when
  work arrives **after** the mark was last changed (late work over MWP). Typing a mark clears
  the flag; for a mark that stands, ticking the hand-in **Completed** on the Homework screen
  clears it too. `GET /gradebooks/:id/grid` returns `handIns` (staff only; empty for a family).
- **Who is told, and who can see it.** Every active teacher on the class
  (Classes → the class → Teachers) is emailed and sees it on the Homework screen;
  administrators see everything. Changing someone's email changes where their mail
  goes but nothing else.
- **Completed.** On the Homework screen a teacher ticks **Completed** to take a
  submission off the default list; **Show completed** brings everything back. Nothing
  is deleted.
- **Teachers are accounts, not addresses.** A class names its teachers (Classes → the
  class → Teachers), any number of them, and the dropbox follows that list: everyone on
  it is emailed (their account address plus any extra addresses they have confirmed on
  their Profile) and sees the work on the Homework screen. The public page names them
  "A & B". The two older standalone classes, *Introductory Physics* and *Algebra II*,
  used to carry one typed `instructorEmail`; migration `20261108040000` turned each into
  a class taught by the account with that email, moved its submissions across, and
  retired the old row. To add or retire a dropbox class, edit the class: tick
  "Accepts homework" and set its teachers.
- **Keeping bots out.** The page fetches a signed form token with the class list and
  sends it as `X-Dropbox-Token`. The server refuses an upload before reading it if the
  token is missing, forged, under 3 seconds old (no human picks files that fast) or over 6
  hours old, or if the browser's `Origin` is another site. A hidden "website" field is a
  trap: anything that fills it gets a success page and nothing is stored. On top of
  that, 15 hand-ins per hour per address. This stops scripts, not someone driving a
  real browser; a CAPTCHA (e.g. Cloudflare Turnstile) would be the next step.
- **S3 layout:** `<class>/<assignment ID>/<student>/<yyyy-mm-dd>_<submission id>/<n>-<filename>`
  in the bucket `dia-homework-dropbox-459779212381` (AWS account DIA, us-east-2, public access
  blocked, encrypted), so the scans of one assignment sit together. Work handed in as "Something
  else…" goes under `unfiled` in place of the ID. `<student>` is the typed name folded to lower case
  with dashes. Every submission is also recorded in `DropboxSubmission` with the ID it was filed
  under (`assignmentCode`; `notifiedAt` stays empty if the email failed, so nothing is lost). Older
  submissions keep their old `<class>/<date>/<id>` keys.
- **Names are typed, and must match exactly.** The page is public, so it cannot offer a roster
  without exposing the children's names; the student types their name. The server then looks for
  exactly one child enrolled in that class whose "First Last", "Preferred Last" or "Last, First"
  equals it, ignoring capitals, accents, spacing and punctuation and nothing else ("Joe" is not
  "Joseph", "Stewart" is not "Stuart"). A match is stored on the submission (`studentId`); a
  miss leaves it empty, shows **Not on the class list** beside the name on the Homework screen
  and says so in the teacher's email. The student is never told which happened, so the page
  cannot be used to test whether a name is on a roster. How to do better for children with no
  email of their own, or work scanned in by the teacher, is the first item in `docs/TODO.md`.
- **Handing in for a student (teachers).** On the **Homework** screen, **Hand in for a student** is for
  scanned paper work, or a child with no email of their own. Pick the class, the assignment and the
  student **from the class list** (nothing to mistype, so the match is certain), add the scans and
  file it. Once a student is chosen, the assignments they have **already handed in or had marked show
  green with a tick**, so what is still unrecorded is plain (work counts when a hand-in exists, or the
  mark has points or is excused or waiting; a "missing" or zero mark does not), and picking a green one
  says so before a second copy is filed. It is filed exactly like work from the public page, under the assignment's ID, recorded
  with the child, and marks the assignment handed in and waiting to be marked; no email is sent, as
  the teacher is the one doing it. The dialog stays open with the class and assignment kept, so a
  stack of scans for one assignment goes in one student after another. A teacher can hand in for
  their own classes only (an administrator, any); `GET /homework/upload-options` and
  `POST /homework/uploads` (multipart: `classId`, `assignmentId`, `studentId`, optional `note`,
  `files`). A child who matched on the public page is filed under the class list's name, so
  "WARD, eleanor" and "Eleanor Ward" share a folder.
- **What the dropdown offers.** A class's published homework that has been assigned (not a test or a
  final, not before its assigned day), newest due date first, then "Something else…".
- **Limits:** 12 files, 20 MB each, 60 MB per submission; photo, PDF and common
  document types only (the stored content type comes from the extension, not the
  browser); 15 submissions per hour per IP address.
- **Configuration:** `DROPBOX_BUCKET`, `AWS_REGION`, `DROPBOX_MAIL_FROM` (an address
  on a domain verified in SES — `ducinaltum.academy` is). Credentials are the
  standard AWS chain: `AWS_PROFILE=DIA` locally; on Railway set
  `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` for an IAM user allowed only
  `s3:PutObject` / `s3:GetObject` on the bucket and `ses:SendEmail`. Without
  `DROPBOX_BUCKET` the page loads but refuses uploads.

## Admissions

A public page at **`/apply`** (no login) where a new family applies for a child, and an
**Admissions** tab (administrators only) where the office reads, decides and enrolls.

**The family's side.** A parent starts with their name and email. From then on the
application is theirs through a private link, `/apply#<secret>`, which the page shows and
emails to them; the secret sits after the `#`, so it never reaches a server log. Four steps,
saved as they type:

1. **Student**: legal and preferred name, date of birth, gender, grade and school year applying
   for, current school, languages, ethnicity (optional), home address, medical needs, learning
   support (IEP, 504, therapies) and anything else.
2. **Parents & guardians**: any number (up to six), each with relationship, email, phone,
   employer, occupation, whether they live with the student, have legal custody, live at the
   student's address (or their own), and which one is the primary contact.
3. **Documents**: learning plans, report cards, psychological or educational evaluations, test
   scores, recommendations, medical records, certificates. PDFs, photos and Word documents, up to
   25 MB each and 40 per application.
4. **Review & submit**: everything read back, with what is still missing in plain words. Submit is
   refused until the student's name, birth date, grade, year and address are there, and each parent
   has a name, a relationship and an email or phone (one of them an email).

After submitting, the family can no longer change what they typed, but **can still upload
documents** ("send us the evaluation when you have it"); the office sees those marked "Added after
submitting". The family never sees the decision on the page: it says "submitted" whatever the
office decides, so the office tells them itself. "Already started?" emails a fresh link to an
address's open applications (always answering the same way, so it cannot be used to find out who
applied); only the hash of a link is stored, so a new link replaces the old one. A sibling is a
second application.

**The office's side.** *Admissions* lists applications by stage (To review, Accepted, Waitlisted,
Being filled in, Enrolled & closed). An application shows the student, each parent, the documents
(downloaded through the API by a signed-in administrator only; never a shareable link) and private
**office notes** the family never sees. It moves **New → Reviewing → Accepted / Waitlisted /
Declined / Withdrawn**. **Send back to the family** reopens it as a draft with a message, and emails
the family a new link. **Enroll** (once accepted) makes the student record and links each parent who
gave an email: to their existing account if that address has one, otherwise a new parent account
whose one-time password is shown once, as on People. A parent without custody is linked without
grade access. The student's profile links back to their application. Each administrator is told in
the app (and by email) when an application is submitted; the home page tile counts those waiting.

- **Code:** `api/src/routes/admissions.ts` (both halves), `api/src/lib/admissions.ts` (links, what
  is missing, who may change what; tested), `api/src/lib/fileStore.ts`; web `pages/Apply.tsx`,
  `pages/Admissions.tsx`, `components/ApplicationFacts.tsx`.
- **Storage:** the private bucket `ADMISSIONS_BUCKET` (in production `dia-admissions-459779212381`,
  AWS account DIA, us-east-2, public access blocked, encrypted, unversioned; the app's IAM user
  `gradebook-dropbox` reaches it through the inline policy `admissions-s3`), or `DROPBOX_BUCKET` under
  `admissions/` when that is unset. The keys carry no names. The IAM user needs `s3:DeleteObject` as well, for a family
  removing a document and the office deleting an application. With no bucket, development keeps the
  files under `api/.devdb/files` and production refuses uploads.
- **Spam:** the same signed form token, hidden field and per-address limits as the dropbox (10 new
  applications and 5 link requests an hour per address). The office can delete an application
  outright (but not an enrolled child's).
- **Running two demos side by side:** `DEMO_DATA_DIR`, `PORT` and `PG_PORT` give `npm run demo` a
  database of its own, and `WEB_PORT` / `API_PORT` move the Vite dev server.

## Deploying to Railway

One service does both jobs: `npm run build` builds the web app and the API, and
`npm start` runs `prisma migrate deploy` before serving. If `web/dist` exists next
to the API, the API serves it and hands any unknown path to the client router.

```bash
railway init            # or: railway link, for an existing project
railway add --database postgres
railway variables --set JWT_SECRET=$(openssl rand -base64 48) \
                  --set ENABLE_SCHEDULER=true \
                  --set APP_URL=https://<your-domain> \
                  --set CORS_ORIGINS=https://<your-domain>
railway up
```

`DATABASE_URL` is provided by the Postgres plugin. Point `api/.env` at the same
database over its public TCP proxy to develop against the deployed data, or at a
local Postgres once that becomes inconvenient.

## Rules worth knowing

- **One thing, several doors.** A teacher should be able to reach a thing from wherever they
  already are, not back out and go in through a special path. An assignment opens in one
  editor (`components/AssignmentEditor.tsx`) from its row in a gradebook's Set up, from its
  column in the grid, and from the piece of work in the lesson plan; a piece of work opens from
  the plan's work list, from its line on a day, and from the assignment it made. Where two
  screens show the same thing, link them, and let a link carry what to open
  (`/gradebooks/:id/setup?assignment=<id>`, `/classes/:id/plan?work=<id>`, `?date=<day>`).

- **Points are decimals in the database and numbers on the wire.** Percentages are
  ratios of small point totals, not money — they are rounded once, on the way out.
- **One error shape** for every failure: `{ "error": ..., "message": ... }`.
- **A bulk save is one transaction.** A half-saved column would be indistinguishable
  from a graded one.
- **Dropping a student sets `droppedOn`** rather than deleting the enrolment, because
  the marks already recorded still have to add up.
- **The model is called `CourseSection`, the UI calls it a class.** `class` is
  reserved in JavaScript; the API speaks the language the school does.
