# Feature requests and changelog

The register of what people have asked this app for, what has been built, and who has
agreed it is right. It answers three questions: *who asked*, *is it built*, *has the
person who asked signed it off*.

How it relates to the other files:

- **This file** is the record of requests and their status. Stakeholders can read it.
- [`docs/TODO.md`](docs/TODO.md) is the working detail: what changed in each file,
  migrations, decisions, open questions, known gaps.
- [`README.md`](README.md) says how the finished feature works.

## Status

| Status | Meaning |
| --- | --- |
| **Requested** | Asked for, not started. |
| **In progress** | Some of it is built and some is not. |
| **Built** | All of it works on the live site. The requester has not yet agreed it is right. |
| **Signed off** | The requester has looked at it and accepted it. Say who and when. |
| **Deferred** / **Declined** | Parked or refused, with the reason. |

**"Signed off" needs a person and a date, and only the requester (or someone they name)
can give it.** Do not mark an item signed off because it was built, or because nobody
objected. Record it when they say so, with where they said it (email, meeting, message).

### Adding a request

1. Add a row to the summary table and a section under "Requests" with the next `REQ-nnn`.
2. Record **who** asked, **when**, and **how** (email, meeting, document), and quote or
   closely paraphrase what they asked for. List the separate things asked for, so each can
   be checked off on its own.
3. When work starts or finishes, change the status and add the date and the commit.
4. When the requester accepts it, fill in "Signed off by" with name, date and source.
5. Anything we build that nobody asked for goes under "Built without a request" at the end.

## Summary

| ID | Request | From | Requested | Status | Built | Signed off |
| --- | --- | --- | --- | --- | --- | --- |
| [REQ-001](#req-001-revised-gradebook-codes) | Revised gradebook codes | Katie Boos | 2026-11-07 | Built | 2026-11-07 | Not yet |
| [REQ-002](#req-002-attendance-codes) | Attendance codes | Katie Boos | 2026-11-07 | Built | 2026-11-07 | Not yet |
| [REQ-003](#req-003-class-resource-embedding) | Class resource embedding | Katie Boos | 2026-11-07 | Built | 2026-11-08 | Not yet |
| [REQ-004](#req-004-reports) | Reports for families, teachers, admin | Katie Boos | 2026-11-07 | Built | 2026-11-07 | Not yet |
| [REQ-005](#req-005-phone-app-for-participation) | Phone app for daily participation | Katie Boos | 2026-11-07 | Built | 2026-11-08 | Not yet |
| [REQ-006](#req-006-automatic-notifications) | Automatic notifications | Katie Boos | 2026-11-07 | Built (timings unconfirmed) | 2026-11-07 | Not yet |
| [REQ-007](#req-007-communication-tracking) | Communication tracking (student notes) | Katie Boos | 2026-11-07 | Built | 2026-11-08 | Not yet |
| [REQ-008](#req-008-lesson-plans-to-daily-task-lists) | Lesson plans to daily task lists (nice to have) | Katie Boos | 2026-11-07 | In progress | | Not yet |

Nothing is signed off yet. Everything below was asked for in one document and none of it
has been reviewed with her.

## Requests

### Wishlist from Katie Boos, received 2026-11-07

Source: "Gradebook Wishlist.docx" (a Word document, kept in the repository root, not
committed). Eight areas, numbered here in the order the document lists them. Dates in
this file follow `docs/TODO.md`; the commit dates in git run a day earlier for some items.

---

#### REQ-001: Revised gradebook codes

- **From:** Katie Boos · **Requested:** 2026-11-07 · **Status:** Built 2026-11-07
- **Signed off by:** nobody yet
- **Asked for:** a new code set: MWP, MWA, MUR, INC, REDO (each worth 0), ABS, GP, EX (none
  affect the grade). MWP is "subject to a late penalty"; MWA "generally not". EX needs
  admin approval.
- **Delivered:**
  - [x] All eight codes, with those values. MWP carries a 10% penalty, set school-wide.
  - [x] EX can only be given by an administrator; a teacher's choice files a request that an
    administrator approves or denies.
  - [x] Old codes renamed in place, so no recorded mark moved.
- **Needs a decision from her:** INC now counts as a zero (it used to be left out), so
  averages for students with INC marks fall. Should MWP vs MWA be suggested from
  attendance? (questions in `docs/TODO.md`.)
- **Not built:** a teacher cannot waive MWP's penalty on one mark; no email to administrators
  when an EX is requested.
- **Changed 2026-12-07:** the grid could not keep a code alongside points, so MWP's late penalty
  never applied. Late work is now typed as `9L` and loses the school's late penalty (see "Built
  without a request").
- Commit `0b6f1a1`. Docs: README "Codes" and "Excused work needs an administrator".

#### REQ-002: Attendance codes

- **From:** Katie Boos · **Requested:** 2026-11-07 · **Status:** Built 2026-11-07
- **Signed off by:** nobody yet
- **Asked for:** P Present, T Tardy, A Absent, MDA Midday arrival, MDD Midday departure.
- **Delivered:**
  - [x] The five codes, as a daily roll for teachers and administrators, and a read-only view
    for families.
  - Beyond the document: one record per student per day (not per class); closures and
    teacher training days refuse a record (see "Built without a request").
- **Decision 2026-11-24 (owner's judgment, to confirm with her):** attendance is **not** taken on
  homeschool days, so it is taken on campus days only (Tuesday and Thursday). Built the same
  day: the roll refuses homeschool days, weekends, closures and training days. Records
  already saved on a homeschool day stay and can be cleared.
- **Not built:** attendance reports, absence notices to parents, and the link between
  attendance and MWP/MWA (waiting on her answer).
- Commit `0b6f1a1`. Docs: README "Attendance".

#### REQ-003: Class resource embedding

- **From:** Katie Boos · **Requested:** 2026-11-07 · **Status:** Built 2026-11-08
- **Signed off by:** nobody yet
- **Asked for:** an area on each class for links and documents; teachers add them; parents
  and students open them from their own login; could include the homework dropbox link.
- **Delivered:**
  - [x] Links and uploaded documents per class, ordered, with a choice of whether families see each.
  - [x] Teachers of the class and administrators add and remove them.
  - [x] Students and parents see them from their login.
  - [x] The dropbox link appears when a class accepts homework.
- **Known gap:** a family reaches a class only once its gradebook is published, so
  resources on an unpublished class are not seen. Uploaded files are not removed from storage
  when a resource is deleted (a permission is missing).
- Commit `9299822`. Docs: README "Class resources".

#### REQ-004: Reports

- **From:** Katie Boos · **Requested:** 2026-11-07 · **Status:** Built 2026-11-07
- **Signed off by:** nobody yet
- **Asked for:**
  - Students and parents: gradebook report (date, grade, codes, remarks, weighted average,
    assignments with no grade yet); special marks report (MWP, MWA, MUR, INC, REDO together).
  - Teachers: class gradebook report with each student's average and the average per
    assignment; assignment list report (no grade yet); special marks report (MWP, MWA, MUR)
    per class, per student, per teacher.
  - Administrators: all reports, all students and classes.
- **Delivered:** [x] every report above, on screen and as spreadsheets, with the access
  rules in one place. A family cannot read another child, a class report, or the ungraded report.
- **Not built:** PDF or print layout; term or date-range filter beyond the student report's
  term; emailing or scheduling a report.
- Commit `0b6f1a1`. Docs: README "Reports".

#### REQ-005: Phone app for participation

- **From:** Katie Boos · **Requested:** 2026-11-07 · **Status:** Built 2026-11-08
- **Signed off by:** nobody yet
- **Asked for:** teachers enter daily participation grades from a phone with one tap, with
  pre-loaded comments ("great participation", "not engaged in the task", "student was
  sleeping in class"); tapandtally.com as the model.
- **Delivered:**
  - [x] An Android app: sign in, pick a class, tap a grade per student, add a remark.
  - [x] Nine starting remarks including those three; each teacher can edit their own list.
  - [x] Each tap writes a mark in the class's "Participation" category.
- **Not built:** iPhone version; working without a signal; automatic updates (the app is
  installed from a file, see `mobile/INSTALL.md`).
- **Decision 2026-11-24 (owner's judgment, to confirm with her):** remarks are visible to parents,
  which is how it already works (a remark is the mark's comment, shown in a published
  gradebook). No change made; teachers should know families read their remarks.
- Commit `c933310`. Docs: README "Phone app".

#### REQ-006: Automatic notifications

- **From:** Katie Boos · **Requested:** 2026-11-07 · **Status:** Built 2026-11-07
  (timings and recipients are our assumptions)
- **Signed off by:** nobody yet
- **Asked for:** an alert to parents when work is marked MWP, MWA, MUR, INC or REDO; a
  weekly progress report for certain classes or grades; a report to teachers "(maybe on
  Monday at noon and Wednesday at noon)" listing those marks, so they can follow up on
  Tuesday and Thursday.
- **Delivered:**
  - [x] Parent alert on typed-in marks in published gradebooks (not for imports or copies).
  - [x] Weekly progress report, Fridays at 4 pm, for classes where it is switched on.
  - [x] Teacher follow-up list, Monday and Wednesday at noon, all five codes.
  - [x] Email through Amazon SES; each person can switch each kind off and add extra addresses.
- **Needs a decision from her:** her document said "maybe" for the days, and "certain
  classes/grades" and the report's contents were not defined. See the list in
  `docs/TODO.md` and **confirm before calling this signed off.**
- **Not built:** alert when a gradebook is published after the mark was entered; alerts to
  students; absence notices; bounce handling; the follow-up list cannot be previewed before sending.
- Commit `0b6f1a1`. Docs: README "Notifications".

#### REQ-007: Communication tracking

- **From:** Katie Boos · **Requested:** 2026-11-07 · **Status:** Built 2026-11-08
- **Signed off by:** nobody yet
- **Asked for:** private notes on a student, including conversations with a student or
  parent. Teachers see their own; administrators see their own plus all teachers'; an admin
  toggle lets teachers see other teachers' notes or administrators' notes.
- **Delivered:**
  - [x] Notes on a student's page, never visible to students or parents.
  - [x] Teachers read their own; administrators read all.
  - [x] Two school-wide switches (other teachers' notes; administrators' notes), both off to start.
  - [x] Edit and removal are recorded; removing hides the note, never erases it.
  - Decision we made: only the author edits a note; the switch is school-wide, not per student.
- **Not built:** per-student switch, search, attachments, follow-up reminders.
- Commit `3d97ebd`. Docs: README "Notes about students".

#### REQ-008: Lesson plans to daily task lists

- **From:** Katie Boos · **Requested:** 2026-11-07 (listed as a lower-priority nice to have)
  · **Status:** In progress
- **Signed off by:** nobody yet
- **Asked for:** teachers upload lesson plans; students and parents can have them turned
  into a daily task list based on a student's class load.
- **Delivered so far:**
  - [x] The school calendar (campus Tuesday and Thursday; closures; training days).
  - [x] A lesson plan editor against that calendar, and loading of the existing Introductory
    Physics, Algebra 2 and Geometry plans (Geometry from Excel).
  - [x] A Word export of a class's plan, one page per week.
  - [x] A gradebook that fills itself from the plan: homework and tests become assignments on
    the plan's days (asked for by Chris Stehno, a teacher, in conversation on 2026-11-24).
  - [x] A plan file (documented, with a schema), downloadable and importable, and a planning kit
    for working out plans away from the app (Chris Stehno, 2026-11-24).
  - [x] Draft and published weeks: families do not see a plan until it is published, and
    administrators can see proposed plans first (decided by Chris Stehno, 2026-11-24).
  - [x] The family and student plan screen (a parent sees their own children, a student only themselves),
    with plan-made assignments held back until their plan week is published (Chris Stehno, 2026-11-24).
  - [x] Families and students are notified when a plan is published or changed, and a per-child To do list
    (a parent's for each child, a student's for themselves) is built from the published plans (Chris Stehno, 2026-11-24).
- **Not built:** ticking an item off as done; saying what changed within a day. No plan exists yet for the spring
  semester or for weeks 1-6 of Physics and Algebra 2.
- **Open questions for her and the teachers:** who writes the spring plans; whether the plan or
  the gradebook owns a due date. (Decided 2026-11-24: families see a plan only once it is
  published.) See
  `docs/TODO.md`.
- Commits `e423b7c`, `7f50f7f`, `fd18432`, `17faf5b`, `18a0d79`, `243dcea`. Docs: README
  "The school calendar" and "Lesson plans".

## Decisions recorded

Answers to open questions are not sign-off. An answer settles one detail; sign-off means
the requester has seen the finished feature and accepts it.

An answer is marked **Owner's judgment** when the project owner gave it from what they
believe the requester wants, and **Confirmed** only once the requester has said so.

| Date | Request | Question | Answer | Basis |
| --- | --- | --- | --- | --- |
| 2026-11-24 | REQ-002 | Is attendance taken on homeschool days? | No: campus days only | Owner's judgment; to confirm with Katie Boos |
| 2026-11-24 | REQ-005 | Should participation remarks stay private from parents? | No: parents see them | Owner's judgment; to confirm with Katie Boos |

Still waiting on Katie Boos (REQ-001, REQ-006): whether attendance should suggest MWP vs
MWA, and the notification days, report contents and recipients.

## Built without a request

Work we did that no stakeholder asked for in writing. Listed so it can be reviewed, kept
or removed.

| What | Why it exists | Date | Signed off |
| --- | --- | --- | --- |
| School calendar | Needed first by REQ-008; also stops attendance on closed days | 2026-11-20 | No |
| Profile page with extra notification addresses | Raised 2026-11-06 in `docs/TODO.md` (requester not recorded); every notification in REQ-006 uses it | 2026-11-08 | No |
| Dropbox classes connected to teachers by account | The dropbox mailed a typed-in address; it now mails each teacher | 2026-11-08 | No |
| Single sign-on for other school apps (photo album) | Requester not recorded; the wishlist document names the photo album as one of the school's apps | 2026-11-07 | No |
| Commit shown on sign-in page and footer | Know which version is live | 2026-11-24 | No |
| Gradebook filled from the lesson plan (homework and tests, out of 100, per-class category weights) | Asked for by Chris Stehno (teacher) in conversation, not in the wishlist; part of REQ-008's direction | 2026-11-24 | No |
| Edit a piece of work from the plan's work list, moving its lines to other days | Asked for by Chris Stehno in conversation | 2026-11-24 | No |
| Lesson plan file: download, import with a preview, offline checker, and a `planning/` kit for working out plans away from the app | Asked for by Chris Stehno in conversation: to feed other teachers' plans against a template and to plan spring without touching the live app | 2026-11-24 | No |
| Notice to families and students when a lesson plan is published or changed (batched after ten quiet minutes); a per-child To do list | Asked for by Chris Stehno in conversation: notify on change; to-do per family (parent view) or per student | 2026-11-24 | No |
| Family and student lesson-plan screen; plan-made assignments held back until the plan week is published | Asked for by Chris Stehno in conversation: parents see their own children, a student only themselves, drafts only to the class's teachers and administrators | 2026-11-24 | No |
| Draft and published weeks of a lesson plan; staff list of plans waiting to be published | Decided by Chris Stehno in conversation: families do not see a plan until published; administrators see proposals first | 2026-11-24 | No |
| Assignment editor (edit name, points, weight, dates, status; reachable from the gradebook list, grid and lesson plan) | Asked for by Chris Stehno in conversation: there was no way to edit an assignment, and screens should link to each other | 2026-11-24 | No |
| Assignment dates shown a day early in US timezones, fixed | A bug found while checking the plan-fed gradebook | 2026-11-24 | No |
| Assignment IDs (`2627_Alg2_5.1_Exercises`) on every piece of homework, shown to teachers only (plan, Word copy, gradebook, Homework screen); the dropbox files each hand-in under its ID and matches the typed name to the class list exactly | Asked for by Chris Stehno in conversation: one name to track what is due, who handed it in, where the scans are and what has been graded, across the plan, the gradebook and his scan folders | 2026-12-01 | No |
| Teacher hand-in on the Homework screen: pick class, assignment and student from the class list and file scans on the student's behalf | Asked for by Chris Stehno in conversation: to upload hand-scanned work and work for students with no email, so it can be graded | 2026-12-01 | No |
| One gradebook per class for the whole year, with a Week / Quarter / Semester / Whole year filter on the gradebook and the lesson plan; `npm run gradebooks:merge` folds the Fall and Spring gradebooks into it | Asked for by Chris Stehno in conversation: a class is for the whole year, so terms should not appear as separate gradebooks or tiles | 2026-12-01 | No |
| The dropbox offers a class's work to pick from as soon as its assigned day has come, even while the lesson-plan week is still a draft (it offered nothing, so students typed free text that could not be matched); a **Title** on a teacher's account ("Mr") names them "Mr Stehno" on classes | Asked for by Chris Stehno in conversation | 2026-12-02 | No |
| The grid shows which students have handed work in that is not marked yet: "in" and a corner flag on the cell, a count on the column (with the names) and under each student; work handed in after a mark flags that cell too | Asked for by Chris Stehno in conversation: the column said "handed in, not marked" without saying who | 2026-12-07 | No |
| Late marks: type `9L` in the grid or a spreadsheet and the school's late penalty (School Setup, starts at MWP's 10%) comes off automatically; families and reports see "late" | Asked for by Chris Stehno in conversation: a late flag so a teacher enters the base grade and the penalty applies itself. Also closes REQ-001's "MWP's penalty could not be applied from the grid" | 2026-12-07 | No |
| Admissions: a public application at `/apply` (student, any number of parents and guardians, supporting documents such as learning plans, report cards and evaluations), and an Admissions tab where administrators review, send back, decide and enroll (which makes the student record and the parents' accounts) | Asked for by Chris Stehno in conversation: new students enter their demographics and their parents' details (more than one parent each), and upload supporting documents | 2026-12-07 | No |
| Status on each To do item: graded (with the mark), marked missing, handed in, or not in once its day has passed, from the gradebook and the homework dropbox; past work still not in listed first | Chosen by Chris Stehno in conversation (2026-12-08) over a tick box: "show status automatically" | 2026-12-08 | No |

## Open questions for stakeholders

Not repeated here, to keep one copy. They are in `docs/TODO.md` under "Questions to take
back to the head of school", "Questions to take back to the head of school and the teachers
(lesson plans)" and "Questions to take back to the head of school (calendar)". Answering
them is what moves REQ-001, REQ-002, REQ-006 and REQ-008 toward sign-off.
