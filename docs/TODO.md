# Feature to-do list

Ideas and known gaps, not commitments. Add to the top; move a line to the README
once it is built.

Who asked for each feature, and whether they have signed it off, is recorded in
[`CHANGELOG.md`](../CHANGELOG.md). When a wishlist item below changes status, update
that file too.

## Admissions *(raised 2026-12-07 by Chris Stehno; BUILT 2026-12-07)*

"Create an admissions form process. New students enter their demographics, parent(s) information
(there can be multiple parents per student). They can upload supporting documents like learning
plans, prior report cards, psych evals, etc." How it works is in the README ("Admissions").

**Changes:** migration `20261207120000_admissions` (`AdmissionApplication`, `AdmissionParent`,
`AdmissionDocument`, `ADMISSION_SUBMITTED` notifications), `api/src/routes/admissions.ts`,
`api/src/lib/admissions.ts` (+ test), `api/src/lib/fileStore.ts`, `ADMISSIONS_BUCKET` in
`env.ts`. Web: `/apply`, `/admissions`, `/admissions/:id`, the Admissions tab and home tile, a link
from the student profile.

**Before families use it in production:**
- ~~Decide where the documents live~~ — done 2026-12-08 (Chris: a bucket of their own): the bucket
  `dia-admissions-459779212381` (AWS account DIA, us-east-2; public access blocked, AES256,
  owner-enforced, no versioning so a deleted document is gone), the IAM user `gradebook-dropbox` given
  Put/Get/Delete on it by its own inline policy `admissions-s3`, and `ADMISSIONS_BUCKET` set on Railway.
- Check the form's questions with the head of school: which are required, whether ethnicity is
  wanted, and anything missing (siblings at the school, parish, how they heard of us, a
  photo/media release, an application fee).

**Still open:**
- How long documents are kept after a decision (a declined family's evaluation should not sit in
  the bucket forever). Nothing deletes them yet except deleting the application.
- The office cannot upload a document on a family's behalf (a paper report card), or edit what the
  family typed; it sends the application back instead.
- A sibling's application starts empty: no "copy the parents from my other application".
- Decision letters are not sent from the app; the office tells the family itself.
- Enrolling does not put the child in classes; that is still done from each class's roster.

## One gradebook per class, for the year *(raised 2026-12-01 by Chris Stehno; BUILT 2026-12-01)*

"A class is for the whole year; terms should not show as separate tiles. Inside the class, filter the
lesson plan or assignments by week, quarter, semester or the whole year." How it works is in the README
("One gradebook per class, for the whole year").

**Changes:** `api/src/lib/period.ts` (a period, the term filter helpers), `loadGrid` takes a `period`,
`GET /gradebooks/:id/grid?from&to`, family / report / export term filters find the year-long gradebook and
narrow it by due date, `POST /gradebooks` refuses a second gradebook for a class,
`api/src/lib/mergeGradebooks.ts` + `npm run gradebooks:merge`. Web: `PeriodPicker`, `api/periods.ts`,
the grid, the lesson plan, the class page ("Gradebook", "Set up the gradebook") and the Classes tile.

**Still open:**
- Only "Quarter 1", "Fall Semester" and "Spring Semester" exist as terms. Quarters 2 to 4 need adding in
  Settings → Terms (the quarter dates are not on the printed calendar), or the Quarter button has just Q1.
- Classes with a single "Quarter 1" gradebook (Logic of English, LS Religion, Science, Language Arts,
  History, Math with Confidence) were left as they are: their grades are published to families. Fold
  them into a year gradebook with `--class "Name" --write` once they are ready (it keeps the data).
- Final grades and remarks are still one per gradebook, i.e. one for the year. A per-quarter or
  per-semester final grade would need a period on `FinalGrade`.
- The Pending queue and Homework screen still list work across the whole year; they could take the same
  period buttons.
- A term-tied gradebook and a year-long one can co-exist (old data); the period only ever narrows a
  year-long one.

## Next up: knowing who handed in what *(raised 2026-12-01 by Chris Stehno)*

Assignment IDs (built 2026-12-01, see "Homework dropbox" below) give every piece of homework one
name across the plan, the gradebook, the dropbox and the scan folders. These are the pieces still
needed to use it.

### 1. How a student is identified when they have no email of their own, or the teacher scans the work in

**The gap.** The dropbox page is public, so a student is only a typed name, matched to the class
list exactly (capitals and spacing aside; "Joe" will not match "Joseph"). That is fragile for a
child who mistypes a name, and it does nothing for work that never goes through the page: Chris
scans paper homework by hand into `HomeWork\Assignments\<set>\<student>\` on his own computer, where
the gradebook cannot see it. Students can have a sign-in with a login ID and no email (README,
"Login IDs and emails"), but the dropbox does not use one.

**Options, roughly in order of how much they fix for how little**
1. **Teacher hand-in on the Homework screen** — **BUILT 2026-12-01** ("Hand in for a student"; README,
   "Homework dropbox"). Handed-in or marked work shows green in the assignment list for the chosen
   student (2026-12-02). Still to do: the same green list for a **signed-in student** (there is no
   student hand-in screen yet; the public dropbox has no login, so it cannot know who is looking); re-file a submission that landed as "Not on the class list" to
   the right child and assignment (today a teacher deletes and hands it in again). A signed-in teacher picks the
   class, the assignment (from the same dropdown) and a **student from the roster**, then drops in
   the scanned PDFs. Same S3 layout, same ID, `studentId` set with no typing and no name to
   mismatch. Fixes hand-scanned work and the "name not on the class list" cases a teacher sorts out
   later (re-file a submission to the right child).
2. **Bulk load from the scan folders.** Rename `HomeWork\Assignments\<set>\` folders to the
   assignment ID (`2627_Alg2_5.1_Exercises\<student>\...pdf`), then a script reads the tree,
   matches each folder name to the roster exactly, uploads to S3 under the ID and records the
   submissions, and lists every name it could not match. This is what ties those folders to the app.
   Depends on the folder rename, and on the grading tool in each class's `Tools\` writing its runs
   by ID.
3. **A per-student hand-in code** (a short code on a card or in the planner) typed beside the name.
   No email, nothing guessable, and it removes spelling from the match. Needs a code per child and a
   way to re-issue it.
4. **Student sign-in on the dropbox** with the login ID they already have: the page then knows the
   child and shows only their classes. Best for older students; needs a session on a page that is
   public today, and children without any login are still left out.
5. **A parent submits for their child** from their own account. Parents already see their children;
   needs an upload on the family screens.

**Questions for Chris:** how many students have no usable email or login? Is it mostly paper
scanned by you, or students photographing work at home? Should a name that does not match be held
for the teacher to file, rather than filed as "unfiled"?

### 2. The assignment tracker (what the IDs are for)

One screen per class: assignments down the side, students across (or the reverse), each cell
showing **handed in** (with the link to the scan), **graded** (the gradebook mark and code) and
**missing** (due, nothing handed in, no mark). Built on `DropboxSubmission.assignmentCode` and
`studentId`, `Assignment.code` and the marks, so it needs no new data; work that arrives outside
the dropbox (option 1 or 2 above) joins it the same way. The class's "Not graded yet" report is the
nearest thing today.

### 3. Folders and tools on the computer

Rename each class's `HomeWork\Assignments\<set>` folders to the assignment ID and have the grading
tools (`Algebra\Tools\evaluate.py` and its Geometry and Physics counterparts) key their runs and
`scores.csv` by ID, so a graded batch can be matched to the gradebook without retyping names.
`npm run plan:ids -- <plan file> --csv` gives the list to rename from.

## Head of school wishlist (received 2026-11-07)

Eight areas, written up as the head of school sent them. **When an item is worked on,
record what changed under it in a "Changes" list (what, files, migrations, behaviour
changes) and move whatever is left to "Still open".** Each is meant to be picked up
as its own piece in a future session. Suggested order: codes first, because reports,
notifications and the phone app all key off them.

### Questions to take back to the head of school

Things we cannot settle ourselves. Add to this list as they come up; remove an entry
once it is answered and built.

1. **Should attendance suggest MWP vs MWA?** *(raised 2026-11-07)* Today attendance and
   the missing-work codes are separate: a teacher picks MWP (missing, student was on
   campus) or MWA (missing, student was absent) by hand, and nothing checks it against
   the attendance roll. The roll is now there, and "was the student on campus that day"
   is exactly what separates the two codes. Questions for the school:
   - Should the gradebook **suggest** the right one (pre-select MWP or MWA from that
     day's attendance, teacher can override), **set it automatically**, or stay manual?
   - Which day counts: the assignment's **due date**, or the day the work was collected?
   - What if **no attendance was recorded** for that day: fall back to asking the
     teacher, or treat it as present?
   - Midday arrival (MDA), midday departure (MDD) and tardy (T) all count as on campus
     today. Is that right for missing work, e.g. a student who left at midday and
     missed an afternoon test?
   - Should it only apply to **new** marks, or also correct existing ones?

2. **Notification timing and recipients** *(raised 2026-11-07, built with these
   assumptions; confirm or correct)*
   - **Weekly progress report:** sent **Friday at 4 pm** school time, only for classes
     where "Send families a weekly progress report" is ticked (the requirement said
     "certain classes/grades"). Is Friday right? Is it per class, or per grade level?
     What should it contain beyond the average, what is missing and what is not graded?
   - **Teacher follow-up list:** **Monday and Wednesday at noon**, all five codes
     (MWP, MWA, MUR, INC, REDO). The requirement said "maybe": are these the days, and
     should it include all five?
   - **Parent alert:** sent to guardians with grade access, for **published** gradebooks
     only, and **not** when marks arrive by spreadsheet import or copy (to avoid emailing
     a whole term at once). Right? Should an alert go out when a teacher later publishes
     a gradebook that already holds missing-work marks? Should students be told too?
   - **Teacher special-marks report** defaults to MWP, MWA and MUR as written;
     INC and REDO are available on request. Fine, or show all five by default?

### 1. Revised gradebook codes — BUILT 2026-11-07

The eight codes (MWP, MWA, MUR, INC, REDO, ABS, GP, EX) are the built-in set. Docs:
README "Codes: the school's vocabulary" and "Excused work needs an administrator".

**Changes**

*Code set (2026-11-07)*
- `api/src/lib/defaults.ts`: `SYSTEM_GRADE_CODES` replaced with the eight codes. MWP,
  MWA, MUR, INC, REDO are `ZERO`; ABS, EX `EXCLUDED`; GP `PENDING`. MWP carries a 10%
  penalty, the rest none. All are `isSystem`.
- Migration `20261107140000_revised_grade_codes`: renames the old built-ins in place
  (M to MWP, A to ABS, Ex to EX, P to GP, I to INC) so no recorded mark moves; INC
  becomes `ZERO` and its marks leave the pending queue; Late is switched off, not
  deleted; the missing codes are inserted for every school. A school with a custom code
  of a new name keeps it.
- `api/src/lib/demoSeed.ts`, `web/src/pages/GradebookGrid.tsx`, `Pending.tsx`,
  `Settings.tsx`: demo marks and screen wording use the new codes; "Mark remaining" and
  "Mark missing" apply MWP.
- `api/src/lib/defaults.test.ts`: four tests pinning the set, treatments and penalty.
- Behaviour change to know about: INC now counts as a zero (it used to sit outside the
  average), so students with INC marks will see their average drop.

*EX needs admin approval (2026-11-07)*
- Schema: `GradeCode.requiresApproval`; new `ExcuseRequest` model and `ExcuseStatus`
  enum; notification types `EXCUSE_REQUESTED` and `EXCUSE_DECIDED`. Migration
  `20261107150000_excuse_requests` (also sets the flag on every school's EX).
- `api/src/lib/scores.ts`: `writeScore` is the one gate. A non-admin choosing a
  `requiresApproval` code leaves the mark untouched and files (or refreshes) a request;
  an admin's write applies directly. A change to the mark cancels a waiting request.
  `WriteContext` now needs `canApprove`, and `writeScores` returns
  `{ scores, excuseRequests }`.
- `api/src/routes/excuses.ts` (new, registered in `app.ts`): `GET /excuse-requests`,
  `POST /excuse-requests/:id/approve | deny | cancel`.
- Callers updated: `routes/scores.ts` (`PUT /scores` returns `excuseRequested`; bulk
  returns `excuseRequests`), `routes/assignments.ts` (mark-remaining), `routes/imports.ts`
  (commit), `routes/codes.ts` (`requiresApproval` on create and update), `lib/grid.ts`
  and `lib/schemas.ts` (the grid carries pending `excuseRequests`; families get none).
- Web: new `pages/Excuses.tsx` and nav tab; reason dialog and dashed "EX?" cell in
  `GradebookGrid.tsx`; "Admin approves" column in `Settings.tsx`; types in `api/types.ts`.
- Verified with an end-to-end script on a throwaway Postgres (request, refresh, approve,
  deny, withdraw, auto-cancel, admin direct EX, mark-remaining, role limits). The script
  is not in the repo.

**Still open**
- Email the administrators when a request arrives (today: in-app notification and the
  Excuses screen), and a pending-count badge on the nav.
- A teacher can still overwrite a mark that is already an approved EX (it is in the
  mark's history). Decide whether to block that.
- A teacher cannot waive MWP's penalty on a single mark; an admin can change the
  percentage school-wide in settings.
- Suggest MWP vs MWA from attendance: needs the head of school's answer (see "Questions
  to take back to the head of school").
- The old Late code is switched off, not deleted. Remove it by hand once no mark uses it.

### 2. Attendance codes — BUILT 2026-11-07

Five codes: **P** Present, **T** Tardy, **A** Absent, **MDA** Midday arrival, **MDD**
Midday departure. Docs: README "Attendance".

**Decisions made** (change them here if the school disagrees)
- **Whole-day, not per class.** MDA and MDD are facts about a child's day, so there is
  one record per student per date.
- **Fixed codes, not editable** like grade codes: other features depend on their meaning.
- Teachers record students enrolled in any class they teach; administrators, anyone.
  Future days are refused; past days stay editable.

**Changes**
- Schema: `AttendanceStatus` enum and `AttendanceRecord` (unique per student and date,
  `date` is a calendar `DATE`, optional `note`, `recordedById`). Migration
  `20261107160000_attendance`.
- `api/src/lib/attendance.ts` (codes, `wasOnCampus`, day parsing, school-clock "today",
  summary counts) with `attendance.test.ts` (5 tests).
- `api/src/routes/attendance.ts` (new, registered in `app.ts`): `GET /attendance`,
  `PUT /attendance`, `GET /attendance/students/:id`.
- Web: `pages/Attendance.tsx` (teacher and admin roll: class and date pickers, one tap
  per code, notes, "Mark the rest present"), `pages/FamilyAttendance.tsx` (read-only,
  last two months), `api/attendance.ts`, types, and an Attendance tab for staff and
  family, both on `/attendance`.
- Verified end to end on a throwaway Postgres (record, change, keep-note, clear, past
  and future dates, a student the teacher does not teach, per-class roll, family
  read-only and own-children-only). The script is not in the repo.

**Still open**
- **Not wired to grades yet.** Nothing suggests MWP vs MWA from attendance. Waiting on
  the head of school: see "Questions to take back to the head of school" above.
  `wasOnCampus()` is ready for it.
- No attendance reports (item 4): absence lists, tardy counts per term, a class report.
- No notification to parents on an absence or tardy (item 6).
- Midday arrival and departure carry no time; the note is the only place to say when.
- A teacher who is also a parent reaches the staff roll on `/attendance`, not the family
  view (the API serves them both; the screen does not yet).
- Attendance is **taken on campus days only** (decided 2026-11-24 on the project owner's
  judgment, not yet confirmed with the head of school; built the same day): the
  roll refuses closures, teacher training days, homeschool days (Mon/Wed/Fri) and weekends
  inside the school year. `noAttendanceReason` in `calendar.ts`, `noAttendanceOn` in
  `calendarDb.ts`; `GET /attendance` returns `noAttendance` (was `noClasses`). Records already
  saved on a homeschool day stay, can be cleared, and still show in a family's history. A date
  the calendar does not cover (no year entered, a weekday outside the year) is not blocked.

### 3. Class resource embedding — BUILT 2026-11-08

Each class gets a resources area on its course profile: links, documents, etc.
- Teachers add and remove resources; students and parents see them from their own login.
- Could hold the link to the homework dropbox upload for that class.
- Needs: a `ClassResource` model (title, URL or uploaded file, order, visibility),
  and file storage if documents are uploaded rather than linked (S3 already used by
  the dropbox).

**Changes**
- Schema and migration `20261108010000_class_resources`: `ClassResource` (link or file,
  `sortOrder`, `visibleToFamilies`) and `ResourceKind`.
- `api/src/routes/resources.ts` (new): list, add link, upload, edit, move, delete and a
  signed `open` link; `api/src/lib/resources.ts` holds the allowed file types and the
  link check. Access is `requireSection`: teachers of the class and admins write, a family
  with a child in the class reads the shared ones.
- `family.ts`: the family class detail now returns `classId`.
- Web: `components/Resources.tsx`, shown on the teacher class page and the family class page.
  The dropbox link appears when the class accepts homework.

**Still open**
- A family sees resources only through a class whose gradebook is published (they reach
  the class page through its grades). A parent view of every class, published or not, would fix it.
- Deleting a resource removes the record but the stored file is deleted best-effort: the
  server's AWS user (`gradebook-dropbox`) has no `s3:DeleteObject`, so uploads are orphaned
  in the bucket until that permission is added for `resources/*`.
- No per-resource folders or descriptions, and no drag-to-reorder (up/down buttons only).

### 4. Reports — BUILT 2026-11-07

Three audiences, each with its own set.

**Students and parents**
- Gradebook report: every assignment with date, grade, codes and teacher remarks, per
  class; the weighted average; and assignments in the gradebook that have no grade
  entry yet.
- Special marks report: MWP, MWA, MUR, INC and REDO combined in one report.

**Teachers**
- Gradebook report for a class: every assignment with date, grade, codes and remarks
  for each student, with each student's average and the average per assignment.
- Assignment list report: assignments with no grade entry yet.
- Special marks report: MWP, MWA and MUR, run per class, per student, or per teacher.

**Admin**
- All report types, for all students and classes.

Notes: the weighted-average calculation already lives in one place (README "Weighted
categories"), so reports should reuse it. Decide on output (on-screen, PDF, XLSX or
CSV; the import side already uses XLSX).

**Changes**
- `api/src/lib/reportData.ts` (new): the finders every report uses and the access rules
  in one place: `findSpecialMarks`, `groupSpecialMarks`, `findUngraded`,
  `buildGradebookReport`. Tests in `reportData.test.ts`.
- `api/src/routes/reportViews.ts` (new, registered in `app.ts`), each as JSON and
  `.xlsx`: `/reports/special-marks`, `/reports/ungraded`,
  `/reports/gradebooks/:id/report`, `/reports/students/:id/gradebook`.
- Web: `pages/Reports.tsx` (teacher and admin: Special marks with code ticks, class and
  group-by; Not graded yet; Class gradebook with averages) and `pages/FamilyReports.tsx`
  (special marks, plus the per-child gradebook report), on `/reports`, with a Reports tab.
- The existing `grades.xlsx` and `transcript.xlsx` exports are untouched.
- Verified end to end (roles, scoping, groupings, spreadsheets). A family cannot read
  another child, a class report, or the ungraded report.

**Still open**
- No PDF or print layout; reports are screens and spreadsheets.
- Assignment averages ignore late penalties, and the report has no term or date-range
  filter yet beyond the student report's term.
- No per-teacher report for an administrator on the "Not graded yet" tab beyond filtering
  by class.
- A teacher who is also a parent reaches the staff Reports screen, not the family one.
- Reports cannot be scheduled or emailed; see item 6 for what is sent automatically.

### 5. Phone app for daily participation grades — BUILT 2026-11-08

Teachers enter daily class participation grades from a phone with one tap, plus
pre-loaded comments ("great participation", "not engaged in the task", "student was
sleeping in class").
- Reference for the interaction model: https://tapandtally.com/
- Open questions: native app vs a mobile-first web page / PWA (the web page is far
  cheaper and shares the existing login); whether each tap creates an assignment-style
  mark or a separate participation record that rolls up into a category; whether
  teachers can edit the canned comment list.
- Pairs with ABS (absent for participation does not affect the grade).

**Decisions made** (the open questions above, answered by building it)
- Native Android app, built locally like FamilyHub's; a PWA was the cheaper option, but the
  school already distributes a phone app this way.
- Each tap writes an assignment-style mark: one 4-point assignment per class day in the
  class's "Participation" category. No separate participation record.
- Teachers edit their own remark list (starting from nine defaults, incl. the three asked for).

**Changes**
- Schema and migration `20261108020000_participation_comments`: `ParticipationComment`.
- `api/src/lib/participation.ts`, `api/src/routes/participation.ts` (new): classes, a day's
  roster, one mark, "fill the rest", and the remark list. The day's assignment is created on
  the first tap under a database lock, so two phones tapping at once make one, not two.
- `api/src/lib/participation.test.ts`: dates, names, scale, default remarks.
- `mobile/` (new): sign-in, classes, the tap screen, remarks. `mobile/INSTALL.md` has the build.

**Still open**
- Online only: a tap with no signal is refused and reverted with a message, not queued.
- Remarks are the mark's comment, so parents of a published gradebook see them (including
  the "sleeping in class" style ones). **Decided 2026-11-24 on the project owner's judgment
  (not yet confirmed with the head of school): that is intended, parents should see them.** Nothing to change; teachers should know their remarks are read by families.
- A class with no Participation category must be set up on the website first.
- Android only, debug-signed APK; no iPhone build, no auto-update.
- Comments are not reordered in the app (list order is creation order).

### 6. Automatic notifications — BUILT 2026-11-07

Builds on the existing notification types (`PENDING_SCORES`, `UNGRADED_ASSIGNMENT`,
`MISSING_WORK`, `GRADE_POSTED`) and digest settings.
- **Parent alert** when an assignment is marked MWP, MWA, MUR, INC or REDO.
- **Weekly progress report** to parents for certain classes/grades.
- **Twice-weekly teacher digest** on Monday at noon and Wednesday at noon, listing
  every MWP, MWA, MUR, INC and REDO in the teacher's classes, so they can follow up
  on Tuesday and Thursday and collect missing work.
- Open questions: school timezone for the noon schedule; per-parent opt-out; whether
  "certain classes/grades" is configured by admin or by the parent; interacts with the
  contact-list idea below (extra notification addresses).

**Changes** (timings are assumptions; see "Questions to take back")
- Schema and migration `20261107170000_notifications`: notification types
  `MARK_ALERT`, `SPECIAL_MARKS_DIGEST`, `WEEKLY_PROGRESS`; `CourseSection.weeklyProgressReport`;
  preferences `markAlerts`, `weeklyReport`, `followUpDigest` (all default on).
- `api/src/lib/alerts.ts` (new): `sendMarkAlerts`, `runFollowUpDigest`,
  `runWeeklyReports`, and the schedule constants. `api/src/lib/clock.ts` (new) holds the
  school-timezone helpers, moved out of `pending.ts`.
- `api/src/lib/scores.ts`: `writeScores` fires parent alerts after the marks commit, for
  typed-in marks only; callers pass `log`.
- `api/src/routes/notifications.ts`: the new preferences, plus
  `POST /notifications/send-follow-up-digest` and `/send-weekly-reports`.
  `server.ts` runs both on the hourly scheduler.
- Web: Settings gets the Monday/Wednesday list switch and an "About your children" card;
  the class edit dialog gets "Send families a weekly progress report".
- Verified end to end: one alert per mark and code, no duplicate on a re-save, a new one
  on a different code, none for other codes, opted-out parents, or unpublished
  gradebooks; the digest and weekly report create once per slot; the scheduled path
  sends nothing off the clock; `all: true` is required to email every parent.

**Still open**
- Times are constants, not settings. Make them configurable if the school wants other days.
- No alert when a gradebook is published after the mark was entered, none for student
  logins, and none for imports or copies.
- The follow-up list and weekly report cannot yet be previewed on screen before sending.
- Email goes out through Amazon SES from `no-reply@diaclassical.org` when `SEND_EMAIL=true`
  (set on Railway 2026-11-07). The AWS user `gradebook-dropbox` was given permission to
  send from the `diaclassical.org` identity. Bounces and complaints are not handled yet.
- A parent with several children gets one email per save, not a daily roll-up.

### 7. Communication tracking — BUILT 2026-11-08

A secure place for notes on a student's profile, including notes from conversations
with the student or a parent.
- Teachers see only their own notes on a student.
- Admin sees their own notes plus all teacher notes.
- **Admin toggle** to let teachers see other teachers' notes and/or admin notes about a
  student (the head of school flagged this as important in the US).
- Needs: a `StudentNote` model (author, student, body, date, optional conversation
  type and who it was with), role-based read rules, and the toggle (school-wide or
  per student, to be decided). Notes must never be visible to students or parents, and
  should be excluded from the SSO claims and the student/parent reports. Consider an
  audit trail for edits and deletions.

**Decisions made**
- The admin toggle is **school-wide**, as two switches: teachers reading other teachers' notes,
  and teachers reading administrators' notes. Both default off. Per-student overrides are not built.
- Teachers only ever read about students in their own classes. A teacher with no class tie to a
  child gets "not found", so nothing confirms the child exists.
- Only the author edits a note (not even an administrator rewrites someone else's words); an
  administrator may remove any note. Removal hides, never erases.

**Changes**
- Schema and migration `20261108030000_student_notes`: `StudentNote`, `StudentNoteEvent`
  (audit trail), `NoteKind`, `NoteAction`, and the two switches on `School`.
- `api/src/lib/notes.ts` (all the rules), `api/src/routes/notes.ts` (list, write, edit, remove,
  history, settings), `api/src/lib/notes.test.ts` (the read/write/edit/remove matrix, plus a test
  that only the notes code touches the notes tables).
- Web: `pages/StudentProfile.tsx` (new, `/students/:id`: notes list, add, edit, remove, history),
  roster names and People → Students link to it, and the switches card on Settings (administrators).

**Still open**
- No per-student visibility override, and no way to mark a single note private from administrators.
- No search across notes and no overview of recent notes; a note is found by opening the student.
- Notes can't carry attachments, and no follow-up reminder ("call back Friday").
- An administrator who is also the student's parent reads every note about their own child, as any
  administrator would.
- The student page holds only notes today; grades and attendance are still reached through the classes.

### 8. Lesson plans to daily task lists — BUILT 2026-11-24 (calendar 11-20, plan editor 11-20, per-child To do list 11-24; status on each item 12-08)

Teachers upload lesson plans; students and parents can have them converted into a daily
task list based on a particular student's class load.
- Needs a structured lesson-plan format (or an AI extraction step from uploaded
  documents), dates per task, and a per-student merge across their classes.
- Items 1-7 are in. The plan is to build it in layers, starting with the calendar:
  1. **The school calendar — BUILT 2026-11-20** (below).
  2. **A standard lesson-plan format and its editor — BUILT 2026-11-20** (below): for each class
     and each lesson day, what is covered in class, what is due, and what students work on at home.
  3. **The per-student daily task list, merged across a student's classes — BUILT 2026-11-24** (the
     **To do** tab; see "Telling families, and the to-do list" below), with each item's status from the
     gradebook and the dropbox since 2026-12-08.

**The calendar (layer 1)**

Duc in Altum is on campus Tuesday and Thursday and works at home Monday, Wednesday and
Friday. Source: the printed 2026-2027 academic calendar PDF. Docs: README "The school
calendar".

**Decisions made** (answered by the school, 2026-11-20)
- **Every class meets on the same two days, Tuesday and Thursday**, and closed days are
  **never made up**. So the calendar has no per-class days, no make-up days and no "moved
  to home" days; a date's kind depends on the school year alone. (An earlier version had
  per-class campus days and two more entry kinds; they were taken out as unneeded.)
- **Closures** are holidays, breaks and major Catholic feasts (8 December, the Immaculate
  Conception). **Teacher training days** are the two yellow days on the printed calendar:
  no classes, no lessons, no homework, **no attendance**.
- **Attendance reads the calendar** for that: a status cannot be recorded on a closure or
  training day. A date the calendar does not cover is not blocked.
- **Classes run Tuesday 18 August 2026 to Thursday 20 May 2027.** Both training days fall
  outside that (13 August, 21 May).
- **Not tied to terms.** A `Term` is a grading period; the calendar does not read or
  change it.

**Changes**
- Schema and migration `20261120000000_school_calendar`: `SchoolYear` (first/last day,
  `campusWeekdays`, default Tue/Thu), `CalendarEntry` and `CalendarKind` (closed, special
  event, which the screens call a teacher training day).
- `api/src/lib/calendar.ts` (the logic, no database), `calendarDb.ts` (reading a year;
  `noClassesOn`), `diaCalendar.ts` (the printed 2026-27 year as data), `calendar.test.ts`
  with a fixture of all 303 printed date cells (`fixtures/dia-2026-27-printed.json`) and the
  33 printed week numbers.
- `api/src/routes/calendar.ts` (new, registered in `app.ts`); `routes/attendance.ts` refuses
  a status on a closure or training day and returns `noClasses` on the roll.
- Web: `pages/Calendar.tsx` on `/calendar` for every role (month grids in the printed
  colours, closures and training days list, year settings; editing is admin-only),
  `api/calendar.ts`, a Calendar tab for staff and families, and a notice on the Attendance
  screen for a day with no classes.
- The demo seed enters the 2026-27 year.
- Verified end to end on a throwaway Postgres (all migrations, then API checks on roles,
  ranges, entries, year edits, delete and the attendance rule), and on screen as an
  administrator and as a parent. The script is not in the repo.

**Still open**
- ~~Attendance on homeschool days.~~ Decided 2026-11-24 (owner's judgment): not taken. The roll now refuses
  homeschool days and weekends as well as closures and training days (see item 2).
- **Nothing else reads the calendar yet** beyond its own screen and attendance: lesson
  plans (layer 2) are next.
- The year has to be entered or loaded by an administrator. "Start from the printed 2026-27
  calendar" does it in one click; later years are typed in by hand.
- No print or PDF layout, and no calendar subscription (`.ics`) for families' phones.
- The Terms (grading periods) are still entered separately, and are not checked against the year.

**The lesson plan editor (layer 2) — BUILT 2026-11-20**

Built from the two plans the school already has in Word (Introductory Physics, Algebra 2), both
covering weeks 7-16 (5 Oct - 18 Dec). Docs: README "Lesson plans".

**What the two plans showed** (the basis for the format)
- Both agree with the calendar: 50 days each, every Mon/Wed/Fri at home and Tue/Thu on campus,
  the same week numbers, and 8 Dec already noted as closed. The calendar, not the plan, says what
  kind of day it is.
- Lines split cleanly by day type. At home: complete, review, read, write, study, prepare. On
  campus: a topic, an activity, a test, an independent work check, a due line.
- A piece of work comes round again: assigned at home, then checked or handed in on a later class
  day with a count "(22 exercises)" that is just the size of the list it was assigned with.
  Algebra's 21 such counts: 19 agree with their list exactly.
- Finals week is a per-class exam schedule on a campus day: Physics has no class Tue 15 Dec and
  its final Thu 17 Dec; Algebra has finals on both.
- The two plans are laid out differently (Physics: dated headings; Algebra: tables of two weeks
  with weekday names only), so a Word importer would be two brittle parsers: the editor comes
  first, and the two plans are loaded by one-off scripts.

**Decisions made** (change them here if the school disagrees)
- **Editor first**, and a loader for these two plans, not a general Word importer.
- **Only a calendar lesson day takes a plan**, and the plan never says what kind of day it is.
- **A piece of work is one thing**, named once per class; its size is counted from the problem
  list, a check or due line adds up what was assigned, and a line that covers only part says which.
- **No required verbs.** A line has a kind (class, activity, test, read, review/study, write,
  prepare, complete, independent work check, due, note) and its text; the label comes from the kind.
- **Saved sentences are per teacher and copied into a line**, not linked.
- **Readable by anyone with access to the class; changed only by its teachers and administrators.**
  Not published or drafted: whatever is saved is what a reader sees.
- **A plan is tied to the gradebook only where a gradebook follows it** (built 2026-11-24, see
  "Gradebook from the plan" below). Otherwise a plan's due dates and a gradebook's are separate.

**Changes**
- Schema and migration `20261120120000_lesson_plans`: `PlanDay` (per class and date, with the
  "no class" reason), `PlanItem` (kind, text, scope, notes, work), `PlanWork` (a named piece of
  work, unique per class), `PlanSnippet` (a teacher's saved sentences), `PlanItemKind`.
- `api/src/lib/plans.ts` and `plans.test.ts` (12 tests on lines copied from both plans),
  `lib/planDb.ts`, `lib/calendarDb.ts` (`calendarDays`, what the calendar says over a range),
  `routes/plans.ts` (registered in `app.ts`).
- Web: `pages/ClassPlan.tsx` on `/classes/:classId/plan` (a week at a time, a day editor with
  reorder, saved sentences and a work picker, the class's work sets with sizes and dates; clicking one opens its name and every line that
  mentions it, with the day and the problems editable on each: changing a day moves the line in
  the plan, to the end of that day (reorder it in the day editor); a work with no assigned or due day
  can be given one, which adds a line; the Due column is the "Due" line, else the day it is checked),
  `api/plans.ts`, a "Lesson plan" button on the class page.
- Loaders: `api/scripts/plans/extract_plan.py` and `api/scripts/load-plan.ts` (see README).
- Verified on a throwaway Postgres (all migrations, 41 API checks across roles, calendar days,
  parts and sums, typos, renaming, orphan cleanup, per-class work sets and snippets), by loading
  both plans (49 days each; re-running leaves the same result; a remote database is refused), and
  on screen as an administrator (reading a week, editing and saving a day, the typo warning).
  The scripts that drove those checks are not in the repo.

**What loading the two plans found** (worth fixing in the editor)
- *Introductory Physics:* every count agrees with its list.
- *Algebra 2:* three problem-list typos: Wed 11 Nov (R-4 Cumulative: `51, 5, 59`, 55 meant), Fri 11
  Dec (Lesson 6.3: `29, 21, 33`, 31 meant) and Fri 18 Dec (Summary Exercises: `19, 13, 27`, 23
  meant). Thu 12 Nov's check says 20 exercises but the list adds up to 24 (so one of them is
  wrong). The 15 Dec due line says 25 and the list gives 24, which is the 21 typo.
- The loader makes its best guess at each line: a note written under a group of lines is put on
  every line of the group (so "Check your answers" lands on one Physics line that also says "no
  checking at home"), and lab reports are tracked as their writing steps, not as a piece of work.
  Both are quick to fix by hand.

**Geometry (third plan, loaded 2026-11-24)**
- Geometry's fall plan is an Excel file (`Math - Geometry Lesson Plans.xlsx`): 16 weekly tables
  with real dates, 17 Aug to 18 Dec. It matches the calendar (skipped weeks included, 8 Dec blank)
  and is the **first plan that has weeks 1-6**. The `geometry` layout in `extract_plan.py` loads
  it: 77 days, 188 lines, 61 pieces of work. Same rhythm as Algebra: Mon/Wed/Fri independent
  work, Tue/Thu instruction, a test, and an "independent work check".
- **What the editor cannot yet say:** ~~"every odd" (EO) in a problem list~~ (done 2026-11-24:
  `3-37 odds, 39, 41` now counts; the Geometry loader still writes EO ranges out as explicit
  lists, which could now be kept as typed); Set III, whose numbers
  restart at 1 (loaded as its own work per lesson); two separately numbered sets in one work
  (Ch. 7 Summary and Review: `1-35` and `1-61`, which the plan counts as 61, not 96).
- **The document's check counts are one short for a range that does not start at 1.** Of 42
  checks with a count to compare, 26 agree with their list. 13 more are exactly the lists counted
  as b-a for each range after the first (`9-18` counted as 9, `26-45` as 19). The plan counts
  them correctly, which is the point of counting from the list. Not explained: Mon 1 Dec "Ch. 6
  L4 (28 & 20 exercises)" (that lesson was assigned and checked on 16-17 Nov, 17 problems); Tue
  25 Aug "Ch. 1 L4 (20 exercises)" counts the lesson and its Set III together.
- **Typos and gaps in the document:** Fri 28 Aug "Ch. 2 L1" lists `1-25` and `21-30` (21-25
  twice); Tue 6 Oct checks "Ch. 4 L7" but means Ch. 3 L7 (Ch. 4 L7 is assigned 21 Oct), so the
  loaded plan has a check on a work not yet assigned; Tue 8 Sep checks "Ch. 2 L5" and its Set
  III, which were never assigned (probably in-class work); Thu 29 Oct says "h. 5 L2" (loaded as
  Ch. 5). Set III has no problem numbers on 7 lines, so its sizes show as blank.
- Not yet done for Geometry: the spring semester, and a check of the loaded plan by the teacher.

**Word export (built 2026-11-24)**
- A **Download Word** button on the plan page and `GET /classes/:id/plan/export.docx` (README,
  "Lesson plans"). One landscape Letter page per week, a Monday-to-Friday table in the shape the
  Algebra and Geometry files already use (Physics lists its days one under another; this is the
  one layout for every class). Colours match the calendar. 11 point type.
- **Decisions made** (change them here if the school disagrees): one layout for every class; a
  week with nothing planned is left out rather than printed blank; a range is widened to whole
  weeks; the document says when it was made; typo warnings are for the teacher and stay off the
  page; teachers are named "First Last" (the app holds no "Mr"/"Mrs"); anyone who can read the
  plan can download it, so a family with a child in the class could too, though no family screen
  offers the button yet.
- **Verified** on a throwaway Postgres with the loaded Geometry plan: all 17 API checks (a week,
  a mid-week range widened, the fall semester, the whole year with the unplanned spring left out,
  Thanksgiving week and an unplanned week refused, bad dates, an unknown class, signed out, and a
  teacher, parent and student outside the class); 11 unit tests on the builder; the files read
  back with python-docx; and opened in Word itself and exported to PDF to look at the layout:
  16 weeks came to 16 pages, one each, with the busiest week about half a page. The button and
  the refusal message were checked in the app. Not checked: how it prints on paper, or in Pages
  or Google Docs.
- **What it shows that needs fixing in the data, not the export:** Geometry's Ch. 7 Summary and
  Review (two sets numbered `1-35` and `1-61`) prints as "61 exercises" on both its days.
- **Not built:** a family or student screen that offers the download; a list layout (a day under
  a day, easier to read on a phone); choosing what to leave out; the problem-list work table as
  an appendix.

**Still open**
- **The daily task list (layer 3):** each student's lines for a date, merged across their classes,
  and a family and student screen to read the plan. The API already allows a family to read a plan.
- **Weeks 1-6 (18 Aug - 25 Sep) have no written plans for Physics and Algebra 2 (Geometry has
  them), by design of history:** the school is new this year, so those weeks were taught
  without them. They are to be backfilled for future years. The spring semester's plans (weeks
  17-33) are not written for any of the three.
- **Carrying a plan into next year.** A plan is stored by date, but both existing plans are really
  addressed by instructional week and weekday (Algebra's has no dates at all), and the loader
  already turns a week and weekday into a date through the calendar. Reusing this year's plans
  (and the backfilled early weeks) next year means copying a class's plan onto the new year's
  calendar by week and weekday: skip closures, flag a week that has no lessons, and keep the work
  sets. Not built.
- **Due dates:** should a due line in the plan create or follow a gradebook assignment's due date?
  Today they are separate, so a moved date has to be changed in both places.
- **Editor conveniences:** copy a day or week, drag to reorder, a template for the weekly rhythm (the
  Algebra plan is almost mechanical), a live count while typing a problem list. (Draft/published is built, see below.
  The Word export is built, see below; a PDF is Word's "Save as PDF".)
- **Several classes at once:** there is no all-classes view of a day yet.

**The family and student plan screen, and tying assignments to the plan's publication (built 2026-11-24, asked for by Chris Stehno)**
- Asked: "tie the gradebook publish to the plan", then a family screen that remembers what parents
  can see and what only admins and teachers can see, with a student view that shows a student their
  own classes and assignments and not their siblings'. Clarified: a parent can have several
  children; a teacher who is also a parent sees all their students as a teacher in the classes they
  teach and the **parent view in every other class** (parents can teach their own children).
- **Tie:** `Assignment.hiddenByPlan` (migration `20261124200000_assignment_hidden_by_plan`), set by the
  plan sync from whether the week of the assignment's first plan day is published (`withHidden`,
  `showsFrom` in `planGradebook.ts`), refreshed when a week is published or withdrawn, and filtered in
  one definition, `lib/visibility.ts` (`FAMILY_VISIBLE_ASSIGNMENT`), used by the family grid, class
  page and assignment list, the missing-work alerts, the special-marks report (family callers only)
  and the homework dropbox. A work that leaves the plan but holds marks becomes an ordinary assignment
  and is no longer held back.
- **A rule I had wrong, now fixed:** draft visibility in the plan routes followed the *role* (any teacher
  saw drafts), so a teacher who is only a parent in a class would have seen another teacher's draft.
  It now follows the class (`worksOnSection`: an administrator, or one of the class's teachers).
- **API:** `GET /family/children` (the children this account may see: a student gets only themselves, a
  parent their own) and `GET /family/students/:id/plan?from=&to=` (at most nine weeks; refused for a
  child not linked to the account; each class's plan with drafts emptied unless the caller works on
  that class, in which case `canSeeDrafts` is true and drafts are marked).
- **Web:** `pages/FamilyPlan.tsx` on `/family/plan` (a **Lesson plans** tab for parents and students; a
  button on the Parents View; a child picker only when there is more than one; draft chip for a
  teacher-parent; unpublished classes named once per day), and `components/DayTypeChip.tsx`, shared
  with the teacher's plan page.
- **Verified:** 3 new unit tests for the hold-back rule and a local run of 48 API checks (plus one of my
  own assertions that assumed the wrong term, not a defect) as an
  administrator, a teacher, a parent of two, a student with a brother, and a teacher who is a parent
  (no sibling or other family's child readable by any of them; drafts hidden from families and from a
  teacher-parent outside her own class; publish and withdraw move the assignments in the list, class
  page and grid together), and on screen as the student, the parent and the teacher-parent.
- **Not built:** the family plan in the phone app; showing families the gradebook assignment behind a line.
  (The merged to-do list and the notification on a change were asked for next and are built: see
  "Telling families, and the to-do list" below.)

**Telling families, and the to-do list (built 2026-11-24, asked for by Chris Stehno)**
- Asked: "families and students should get a notification when a lesson plan is changed; todo list
  should be per family (parent view) or per student (students only care about their own work)."
- **Notification:** `PlanChange` (migration `20261125000000_plan_changes`) records each published day a save
  altered (a fingerprint of the day's lines before and after, so a save that changes nothing records
  nothing) and each week newly published. `runPlanChangeNotices` (`lib/planAlerts.ts`, every five minutes)
  sends one notice per person per class once the class has been quiet **ten minutes**: in-app
  (`PLAN_CHANGED`) and by email like the other notifications. Dropped before sending: a week withdrawn
  since, edits inside a week being announced as new. Never sent to administrators or the class's own
  teachers. Preference `planAlerts` (default on). `POST /classes/:id/plan/notify` skips the wait. The pure
  rules are in `lib/planNotice.ts`.
- **To do:** `GET /family/todo?from=&to=` (`lib/planTodo.ts`) and `pages/FamilyTodo.tsx` (`/family/todo`).
  One list per child the account may see. Homework on the day it is checked or handed in (with the day it
  was set, shown only when that week is published); never-checked work on its assigned day; tests and
  READ/WRITE/PREPARE/REVIEW lines on their own days. Drafts only for a teacher who teaches that class.
- **Web:** `components/PlanNotices.tsx` ("What changed", with Dismiss and Mark all read) on the family home,
  To do and Lesson plans screens; a Settings checkbox for parents and students.
- **Verified:** 10 new unit tests; a local run of 36 API checks (draft edits silent; publish announced to
  parent and student but not admin or teacher; a teacher-parent told only about the class she does not
  teach; two edits one notice; no-op save silent; withdraw-before-sent silent; opt-out honoured; to-do lists
  per child, a student's own, drafts marked only for the teaching teacher-parent); the ten-minute wait
  checked against the sweep itself; and on screen as a parent and a student. Email goes out through the same
  path as the other notifications, which is off in a local run, so no real mail was sent.
- **Not built:** saying *what* changed in a day (the notice names the days, not the lines); a digest option
  instead of per-change notices; push notifications on the phone. (Marking an item done is answered by the
  status below, not by a tick box.)

**Where each child stands on each item (built 2026-12-08, chosen by Chris Stehno)**
- Chosen over a tick box: the status comes from what the school already records, so nobody ticks anything.
- Each homework and test item on **To do** is matched to the gradebook assignment the plan made for it
  (`Assignment.planKey`: `work:<id>`, `test:<name>`), in any gradebook of the class, if families may see it.
  Its status for that child: **Graded** with the mark ("9/10", "9/10 late", a code's label), only from a
  gradebook whose grades are published, linking to the child's marks in the class; **Marked** with a code
  that counts as zero and no points (missing, make-up, incomplete, redo); **Handed in** (a dropbox hand-in or
  one a teacher filed, matched to the child), also said when the only mark is in an unpublished gradebook;
  **Not handed in** (DUE) or **No mark yet** (CHECK, WORK) once the day has passed with neither. Tests
  never get "not in". An item with no assignment behind it (reading, writing) has no status.
- The page now also reads the last four weeks and lists, above the days, **Still to hand in**: past work not
  in yet or marked missing, with a link to the dropbox. `GET /family/todo` allows 62 days and returns the
  school's `today`.
- Changes: `lib/planTodo.ts` (`planKey` on each item, `todoStatus`, `familyMark`, `workRecords`) and
  `planTodo.test.ts` (7 tests); `testPlanKey` exported from `lib/planGradebook.ts`; `routes/family.ts`;
  `web/src/pages/FamilyTodo.tsx`, `api/types.ts`, a `.chip.graded` style.
- Verified: unit tests; in the demo, a plan loaded and published in one class and a late mark, a missing
  mark and a dropbox hand-in given to one child: the parent and the student see all four states on that
  child, the sibling and the teacher-parent's child see only "No mark yet". Not looked at on screen (no
  browser here): the page typechecks and builds.
- Open: a CHECK item is checked on paper in class, so until the teacher enters marks the list says "No mark
  yet" for work the child did; worth watching whether families read that as missing work.

**Publishing a plan (built 2026-11-24, decided by Chris Stehno)**
- Decisions (his): **families do not see a plan until it is published**; **administrators can see
  proposed plans before publishing**. Mine, to confirm: publishing is **per week** (a week is what
  is handed out); **a class's teachers and administrators can both publish**; an edit to a published
  week is live (no "changed since published" marker); loading a plan file leaves publication as it
  was.
- Schema and migration `20261124180000_plan_weeks`: `PlanWeek` (class, the Sunday that starts the
  week, who and when); a week with no row is a draft. Hand-written; the unrelated dropbox
  foreign-key difference `prisma migrate diff` reports was left out again.
- `lib/planPublication.ts` (`weekStartsIn`, `withPublication`, `forFamilies`, `setPublication`,
  `awaitingPublication`) and `planPublication.test.ts`. `routes/plans.ts`: every day reports
  `published`; a family reading a draft week gets the calendar and no lines (and no reason for a
  missing class); its Word and plan-file exports skip drafts (a 400 "Nothing is published" if that
  is everything); staff export drafts freely. `POST /classes/:id/plan/publication` (`from`, `to`,
  `published`; at most 60 weeks; only a week with something planned can be published) and
  `GET /plans/awaiting` (from the current week on).
- Web: a status row on the plan page (Draft / Published, Publish this week, Publish everything
  through this week), a "Lesson plans waiting to be published" card on Classes for staff, and a
  warning in the import preview when days are in published weeks.
- **Verified:** 5 unit tests and a local run of 34 API checks across an administrator, the class's
  teacher, a parent and a student (draft hidden, calendar kept, downloads refused, publish and
  withdraw, edits live, bulk publish, the waiting list), and on screen as an administrator.
- **Everything is a draft in production today** (nothing has been published), and no family screen
  exists, so nothing changes for families yet.
- **Not built:** a "changed since published" marker; publishing only
  by an administrator (a setting if wanted). **Gaps
  worth knowing:** assignments a gradebook that follows the plan makes from an unpublished plan are
  governed by that gradebook's own publish switch, not by the plan's, so a published gradebook can
  show their names and due dates before the plan week is published.

**The plan file, import, and the planning kit (built 2026-11-24, asked for by Chris Stehno)**
- Asked: a canonical format other teachers' plans can be fed against, export from the site in that
  format so it can be edited outside the app and re-uploaded, and a jumping-off point for separate
  conversations about spring and future years without uploading anything to the running app.
- **The format** (`docs/plan-format/README.md`, `lesson-plan.schema.json`): the JSON the extractors
  already wrote, now documented and versioned (`format: dia-lesson-plan`, `version: 1`), strict (a
  typo'd key is an error), with a `date` or a `week` + `weekday` per day. Old extractor files still
  load. Rules in `api/src/lib/planFile.ts` (zod; `parsePlanFile`, `checkPlanFile`, `buildPlanFile`);
  the JSON Schema is generated from them (`npm run plan:schema`, new dev dependency
  `zod-to-json-schema`).
- **Export:** `GET /classes/:id/plan/export.json`; the Download dialog has Word or Plan file.
  **Import:** `POST /classes/:id/plan/import` (preview, or `write: true`; all or nothing in one
  transaction, then the gradebook sync), and an Import plan file button with a preview. The loading
  that `load-plan.ts` did is now `lib/planImport.ts`, used by both.
- **Tools:** `npm run plan:check | plan:load | plan:export | plan:schema | plan:calendar`.
- **`planning/`:** `CLAUDE.md` (the brief; also says to stay offline), a `.claude/settings.json` that
  denies `railway`, `ssh`, `curl` and the database loaders for a session started there (a seatbelt,
  not a guarantee), `conventions.md` (counted from the three plans), `calendar-2026-27.json`,
  `template.plan.json`, `examples/` (the three fall plans) and `work/` (gitignored).
- Also: repeated numbers in a problem list are now one warning ("1-35 are listed twice") instead
  of one per number; Geometry's Ch. 7 showed 35.
- **Verified:** 11 new tests (`planFile.test.ts`) and a local run of 29 API checks: export equals the
  example byte for byte, import preview writes nothing, import then export gives the same plan,
  loading twice changes nothing, a closure and an unknown week are left out with reasons, a
  gradebook that follows the plan is filled, refusals read in plain words, and on screen the
  download dialog and the import preview and load.
- **Not built:** a Word or Excel *import* (the extractors are one-off scripts for these three
  documents; another teacher's document is turned into a file by an assistant or by hand); a
  merge mode that keeps lines on days the file also names; copying a plan to next year by week and
  weekday; a `plan:check` that knows a calendar other than 2026-27; version 2.

**Gradebook from the plan (built 2026-11-24, asked for by Chris Stehno)**
- Why Algebra II and Physics gradebooks were blank: they had no gradebook at all (and no term, and
  no students enrolled). The plan and the gradebook were separate things.
- Decisions (his): homework and tests are each **out of 100**; category weights per class (the
  usual Homework 20 / Tests 60 / Participation 10 / Final 10); **semesters, not quarters**, for
  his three classes; plan **Test** lines are graded too, quizzes and participation by hand.
- Schema and migration `20261124120000_plan_gradebook`: `Gradebook.followsPlan`,
  `Category.planRole` (`HOMEWORK` / `TEST` / `FINAL` / none) and `Assignment.planKey` (unique per
  gradebook; `work:<id>` or `test:<name>`, stable when a day moves). The migration is trimmed of
  an unrelated dropbox foreign-key difference that `prisma migrate diff` also reports.
- `lib/planGradebook.ts` (`gradeItems`, `reconcile`, `roleForCategory`, `syncPlanGradebooks`) and
  `planGradebook.test.ts`; `routes/gradebooks.ts` (`followsPlan` on create and patch, `planRole` on
  a category, `POST /gradebooks/:id/sync-plan`); `routes/plans.ts` syncs after a day or a work is
  saved (a failed sync is logged and never fails the save); `load-plan.ts` syncs too.
- Web: a box on **New gradebook** (ticked for a class that has planned work), and on **Set up** a
  box, an "Update from lesson plan" button, a "Fed by the plan" column and a "from the plan" tag.
- **Assignment editor** (`components/AssignmentEditor.tsx`; before this there was no way to edit an
  assignment in the app, only to add one): name, category, points, weight, assigned and due days,
  description, status, extra credit, handed in, delete (not for a plan-made one). Opens from the
  Set up list (row or Edit), the grid column (Edit) and `?assignment=<id>`; the lesson plan's work
  popup lists "In the gradebook" with a link to it, a day line's work title opens the popup, and
  `/classes/:id/plan?work=<id>` / `?date=<day>` land on a work or a week. API: an assignment's
  `dueOn` / `assignedOn` can be cleared with null (they could not be before), and it reports
  `planWorkId`. Verified on the throwaway database and on screen both ways.
- Also fixed: assignment dates were shown through the browser's timezone, a day early in the
  Americas (stored as midnight UTC); `dayOnly` in `api/calendar.ts` is used everywhere they show.
- **Verified** on a throwaway Postgres (34 API checks: filling, categories and points, tests and the
  final, moves and renames following the plan, points kept, hand-made items left alone, deletion
  refused, unmarked removed and marked kept, spring split, turning it on later, roles, access).
- **Not built:** a plan-made assignment is created PUBLISHED, so a family sees an empty cell for
  work not yet due (**now fixed for plan-made assignments**: see "The family and student plan screen"
  below). No per-category "drop lowest" default. The
  Quarter 1 gradebooks of other classes are untouched. A test that is renamed in the plan is a
  new assignment (its key is its name), so grade it before renaming. Marks on a test whose line
  moves day are kept (the key is the name, not the date).

### Questions to take back to the head of school and the teachers (lesson plans)

1. **The spring semester:** who writes those plans, and by when? (Weeks 1-6 are answered: none
   exist for Physics and Algebra 2, and they will be backfilled for future years.)
2. **Who owns a due date,** the plan or the gradebook? Answered for a gradebook that follows the
   plan: the plan owns the name and dates, the gradebook owns the grading.
3. **Do other teachers' plans look like these two?** The format comes from one teacher's two
   classes. A plan from another teacher or subject would test it.
4. ~~**Should families see a plan as soon as it is saved?**~~ Answered by Chris Stehno, 2026-11-24:
   **no, not until it is published** (built, see "Publishing a plan" above), and administrators can see
   a proposed plan before it is published.

### Questions to take back to the head of school (calendar)

1. **Are the other closures named right?** The printed calendar colours them but does not
   name them. Entered as Labor Day (7 Sep), Fall Break (28 Sep-2 Oct), Thanksgiving Break
   (23-27 Nov), Christmas Break (21 Dec-8 Jan), Presidents' Day Break (15-19 Feb), Spring
   Break (22-31 Mar), Memorial Day (31 May). (8 December is confirmed: the Feast of the
   Immaculate Conception.)
2. **When do the quarters run?** Quarter 1 is entered as 18 Aug-16 Oct in the demo data only;
   the printed calendar shows no quarter dates.

## Needs thinking before anyone builds it

- **Contact list — first version built 2026-11-08** (Profile page, `NotificationAddress`): one list per
  user, used by every notification email (pending digest, follow-up list, mark alerts, weekly
  report), up to 5 extras, each confirmed by a 6-digit code emailed to it. NOT yet done: the
  homework dropbox now mails each teacher of the class through the same list (2026-11-08); non-user
  contacts (an aide) are not covered. Original notes:
  **Contact list: teachers choose their own notification emails, possibly several.**
  Today a notification address is whatever is on the account (the gradebook login) or,
  for the homework dropbox, a single `instructorEmail` typed into a `DropboxClass`
  row. The idea (raised 2026-11-06, not yet designed) is a contact list where each
  teacher specifies where their notifications go, and perhaps more than one address
  per person. Questions to settle first:
  - One list per user that every notification type uses, or a choice per type
    (pending digest, new homework, grade posted)?
  - How an extra address is verified before mail goes to it, and how SES sandbox /
    verified-identity rules affect that.
  - How it ties into the dropbox: a class would name a teacher (a user) rather than
    carry its own email, and a class with two teachers would notify both.
  - Whether the same list could also hold non-user contacts (an aide, a co-teacher
    without a gradebook login).

## Accounts (docs/LOGINS.md)

- ~~A "change my password" screen~~ — built 2026-11-08: **Manage Profile → Password** (any
  signed-in account; signs out every other session).
- Two real accounts now exist (`cstehno`, `kboos`); everyone else is still a demo
  account with a published password. Passwords in `docs/LOGINS.md` should be removed
  once the one-time ones are used.

## Single sign-on (docs/SSO.md)

- **Single sign-out.** Signing out of the gradebook does not end sessions in other
  apps (only a password change, deactivation, "all devices", or an admin switching the
  app off does). OIDC front/back-channel logout would fix it.
- **Richer claims** if the photo album needs them: which classes a teacher teaches,
  or which classes a parent's children are in. Today an app only gets the account type.
- **Signing-key rotation.** One key is published; rotating needs a second key kept in
  the JWKS for an overlap.
- **Token endpoint rate limiting** (client secrets are long and random, so low risk).
- Show a person which apps they have signed in to, and let them revoke one.
- No tests in `npm test` for the OIDC code: it was checked with an end-to-end script
  (46 checks: PKCE, replay, refresh reuse, role limits, CORS) that is not in the repo.
  Worth turning into a proper test once the API tests have a database to run against.

## Homework dropbox

**Assignment IDs, and filing hand-ins by them — BUILT 2026-12-01** (asked for by Chris Stehno). Every
piece of homework has an ID such as `2627_Alg2_5.1_Exercises`; the dropdown on the dropbox page
files each hand-in under it. Docs: README "Assignment IDs" and "Homework dropbox".

**Changes**
- Migration `20261201000000_assignment_codes`: `CourseSection.idCode`, `PlanWork.code` (unique in
  the class), `Assignment.code` (unique in a gradebook), `DropboxSubmission.assignmentCode` and
  `studentId`. No data is changed by the migration; the server fills IDs in when it starts.
- `api/src/lib/assignmentCode.ts` (pure rules + `assignmentCode.test.ts`, which uses the real titles
  from the three class plans) and `assignmentCodeDb.ts` (`ensureWorks`, `fillAssignmentCodes`,
  `backfillAssignmentCodes`, called from `server.ts` at start-up, the plan save and sync, assignment
  creation and gradebook copying, and the dropbox).
- `planDb.ts`: a new piece of work gets its ID; `loadPlan` returns it only when asked
  (`{ codes: true }`), so nothing that serves a family can show one by omission. `editWork` can change
  an ID (checked, unique in the class). `planGradebook.ts`: plan-made assignments take and follow the
  work's ID (an ID clash with a hand-made assignment is told apart rather than failing the sync).
- `planDocx.ts` / `routes/plans.ts`: the Word copy shows `[ID]` after each piece of work for a
  teacher or administrator, with "Teacher copy" in the footer; `?ids=0` leaves them off. A parent or
  student never gets them whatever they ask for.
- `routes/dropbox.ts`: the dropdown offers published homework that has been assigned (no tests or
  finals, nothing before its assigned day); a hand-in is filed in S3 under
  `<class>/<assignment ID>/<student>/...`, records the ID and the exactly-matched `studentId`, and the
  teacher's email shows the ID and warns when the name matches nobody. `routes/homework.ts` and
  `Homework.tsx` show the ID and "Not on the class list".
- Web: ID on plan lines, a column in "Work in this class", an editable field in the work dialog, a
  read-only one in the assignment editor, "Assignment ID prefix" in the class's Edit dialog,
  "Show assignment IDs" in the plan download. `npm run plan:ids` lists a plan file's IDs offline.
- Verified end to end on a throwaway Postgres (migration, IDs from a saved plan, teacher and parent
  views of the plan, the Word copy with and without IDs, a gradebook following the plan and keeping
  the ID through a rename and a manual change, the public list, exact name matching, and the
  backfill, which is idempotent). Not exercised: a real upload and SES send (needs the bucket).

**Still open**
- Existing submissions are not re-filed or given an ID: `assignmentCode` is null on everything handed
  in before this, though `assignmentId` still links it to its assignment.
- The first deploy gives every existing class an ID prefix worked out from its name. Check each
  class's *Assignment ID prefix* once (Classes → Edit) before relying on it: a class not named
  Algebra, Geometry, Physics and so on gets the first four letters of its name.
- Long titles are cut at about 44 characters, so two long Physics titles can end in the same words
  and one gets `_2`. Rename an ID by hand if it reads badly.
- An ID changed in the app is not carried by the plan *file* (the format has no field for it), so
  `plan:ids` and a re-import into another class make fresh ones.
- Names must still match exactly, and the typed name is all the page knows; see "Next up" above.

**Classes are connected to teachers by account, not by email — BUILT 2026-11-08.** A class
can have any number of teachers; the dropbox mails and shows work to all of them.

**Changes**
- Migration `20261108040000_dropbox_classes_by_teacher`: each active standalone
  `DropboxClass` (Introductory Physics, Algebra II) becomes a class taught by the active
  account(s) whose email was on the row (matched ignoring case; the first teacher is the
  lead only if the class had none). An existing class of the same name is reused and
  switched on; submissions move to the class; the old row is switched off, not deleted.
  A row whose email matches no active account is left alone, with a warning, and is not
  offered (nobody could be told).
- `api/src/routes/dropbox.ts`: the public list and the hand-in use classes only. Recipients
  are every teacher of the class, by account, through the Profile contact list
  (`recipientsForTeachers` in `lib/addresses.ts`), so a changed email or an added address
  needs no change to the class.
- `api/src/routes/homework.ts`: a teacher sees a class's homework because they teach it,
  never because an address matches. Work handed in to a retired standalone class is
  visible to administrators only.
- `DropboxClass` is marked retired in the schema; nothing reads `instructorEmail`.
- Verified on a throwaway Postgres: the migration against old-style data (case, existing
  class, unmatched and inactive-owner rows, re-run), and through the API a two-teacher
  class with one teacher's email changed, extras (confirmed and unconfirmed), no emails on
  the public page, and teacher/co-teacher/admin visibility. Not exercised: a real upload
  and SES send (needs the bucket).

**Still open**
- Drop the `DropboxClass` table and its columns once no submission still points at one
  (check the live data first).
- A screen to add and retire classes exists as the class screens (Accepts homework + Teachers),
  but there is no single "dropbox classes" page.
- The older "Introductory Physics" class had a gradebook class of the same name already:
  its teachers now include whoever was on the old row. Check the Teachers list on both
  classes on the live site after deploy.
- **Homework only lists *published* assignments.** A draft cannot be handed in to, and
  an assignment copied into a new term's gradebook appears under the same class with the
  same name (so a student may see two "Week 1 Work" entries across terms).
- Stronger bot defence if the token + honeypot prove too weak: a CAPTCHA such as
  Cloudflare Turnstile (needs a free account and two keys).
- A tick for "completed" is shared by all of a class's teachers.
- Retention: decide how long files stay in the S3 bucket (no lifecycle rule yet).
