# What SchoolCues' Grade Book actually does

Notes from a read-only tour of the school's own portal, signed in as a teacher
(2026-09-18). Recorded here because it is the thing this app replaces, and
because several of its limits are precisely what the school asked us to fix.

Screenshots stayed out of the repo — they carry real student names.

## Where it lives

The Grade Book is the newer, MVC part of an otherwise WebForms app:

| Screen | Route |
| --- | --- |
| Subjects (landing) | `grademodule/gradesetup/classes` |
| One subject's gradebook | `GradeModule/GradeSetUp/Index?SubjectId=…&SubjectTeacherAssignId=…&AcademicSessionId=…&AcademicSubSessionId=…` |
| Reports | `GradeModule/GradeSetUp/Reports` |

Every module link on the portal home is an ASP.NET postback rather than an
`href`, which is worth knowing if anyone automates against it again.

## The Subjects screen

A card per class, three to a row, each carrying: subject name, **Term**,
**Course ID**, **Teacher**, **Grade Method**, **Grading System**, a head-count
badge, and — prominently — *N published assignments / N unpublished
assignments*. Above the cards: a **COPY PREVIOUS ASSIGNMENT** button, an academic
year selector, a search box, and an A–Z filter strip.

Two grade methods appear in use at the school: **Grade % Max Weightage** and
**Letter Grade (A,B,C,D,F)**. "Grading System: Assigned" is a separate,
admin-configured thing attached to each subject.

## The gradebook screen

Toolbar: Academic Term (Sem-Qtr, Semester 1, Quarter 1–4), Filter by category,
Sort By Due Date, Status (All / Published / Un Published), **Add Assignment**,
**Setup Final Grade / Remarks**, and arrows to page between subjects. The grid
itself is Student × assignments with an **Average** column, and one SAVE button
for the whole screen.

Codes complete as you type: `A` fills `ABS`, `N` fills `NC`, `I` fills `INC`.

## Their three codes — and why the school wants different ones

Quoting the note printed under their own grid:

- **ABSENT (ABS)** — "automatically gives the student a 0 on the assignment.
  This will impact their grade until they are able to make up the assignment."
- **NO CREDIT (NC)** — "removes the assignment from all grade calculations …
  it is as if the assignment never existed for them."
- **INCOMPLETE (INC)** — for work not submitted on time where an extension was
  given. "The average score and final grade **cannot be calculated** for the
  subterm and the full year until a mark is assigned, or NC has been selected."

This explains the brief we were given:

| The school asked for | Because in SchoolCues |
| --- | --- |
| Absent **vs** missing | There is no separate "missing". `ABS` zeroes the grade, so being ill and not handing work in are the same mark. |
| Ability to mark **pending** | `INC` is the nearest thing, and it **blocks the average and the final grade** until someone resolves it. |
| **Notify** when something is pending | Nothing tells you an `INC` is outstanding — you discover it when a grade will not compute. |

So our treatments are a deliberate correction, not a reinvention:

- `EXCLUDED` ≈ their `NC`, and is what our **Absent** uses — an absence stops
  hurting the average.
- `ZERO` is our **Missing**, which is what their `ABS` really means.
- `PENDING` replaces `INC`: it leaves the mark out of the average, **the grade
  still computes**, and the item goes into a queue that chases itself.

## Reports

Tabs: Report Cards, Transcripts, Miscellaneous, Checklist. Under Report Cards,
the only report type offered is **Progress Report**, gated behind an admin
"Gradebook setup (complete first)" step.

## Gaps in ours, worth deciding on

1. **Setup Final Grade / Remarks** — a per-student final-grade override and a
   written remark for the term. We have neither.
2. **Report cards / progress reports / transcripts** — we compute the grades but
   produce no document.
3. **Comment banks** — canned remarks a teacher picks from, per their marketing.
4. **Copying across teachers.** Their copy form is From (year, teacher, subject)
   → To (year, teacher, subject): a teacher can pull another teacher's
   assignments. Ours copies only between gradebooks the signed-in teacher can
   already see, which is tighter; an admin-only cross-teacher copy would close
   the gap without opening the door for everyone.

## Chrome, for reference

Nav band `#235866`, footer `#45906C`, page `#F8F6F7`; Bootstrap 3, Font Awesome,
jQuery 1.5.1 under a 4 KB custom stylesheet. Module tiles are a flat 90×70 block,
square corners, dark glyph, hard offset shadow. We keep that tile geometry and the
two-line tab, in Duc in Altum's palette rather than theirs.

## The new look (December 2026)

SchoolCues redesigned the portal. Sign-in moved to `portal.schoolcues.com/sign-in`,
behind a bot check, and the Grade Book now lives at
`/learning/gradebook/<id>/grade-entry`. Read from a printed copy of a Physics
Grade Entry page (2026-12-07): it is a Tailwind-style app set in Lato, white
throughout, with slate hairlines (`#e2e8f0`), dark slate text (`#0f172b`) and one blue
accent (`#0068db`) for the active tab and the student links.

- **Head:** a back arrow, the class in bold ("Physics (PHY-1-26)"), and one line of
  facts under it ("PHY-1 · 2026-2027 Sem-Qtr · High School Courses v29").
- **Tabs:** Assignments · Grade Entry · Reports, plain text between two hairlines,
  with the active one shown in blue.
- **Toolbar:** an assignment filter on the left, and a "Saved" status and **Release
  Grades** on the right.
- **Grid:** Name on the left and Grade pinned on the right ("88% · B"). Each column is
  headed by the assignment's name over a small line reading *category · points ·
  due date*, with a menu icon beside it. Under the head is a **Calculation** row
  holding a green outlined "Included" pill per assignment and "44 of 57 included"
  under Grade. "No Credit" now shows written out in the cell.

Ours copies that layout in Duc in Altum's colours and faces: the tabs are
Assignments (our setup) · Grade Entry · Final Grades · Bulk Upload. The Calculation
row reads Included, Extra credit or Draft, because only published work counts.

## The grid in use

Column headers carry, stacked: category, assignment name, due date, points
possible, and the word **Published**. Both category and name are truncated to
about ten characters — "Quizzes/…", "Catechis…" — which is unreadable once a
teacher has more than a couple of similar assignment names. Ours shows them in
full and colours the category.

Under the last student there is an **averages row**: the mean mark for each
assignment, and the class's overall average. We now have the same thing, counting
the marks that count — numbers, plus codes that stand for a zero — and leaving
absent, excused and pending out, exactly as a student's own average does.

Two icons sit under each assignment column: a red "no entry" and a green upload,
the latter suggesting marks can be uploaded a column at a time as well as a
sheet at a time.

**Their averages truncate rather than round.** A student with 81 and 100 out of
100 each shows as 90.00%, not 90.5%. Every student is therefore shown slightly
worse than they did. Ours rounds to two decimals.
