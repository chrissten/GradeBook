import bcrypt from "bcryptjs";
import type { Prisma, PrismaClient } from "@prisma/client";
import { seedSchoolDefaults } from "./defaults.js";
import { dia2026YearData } from "./diaCalendar.js";

/// Demo data shaped like the school's real SchoolCues instance, so the two can be
/// put side by side: the same subjects, the same Quarter 1 dates, five children to
/// a class. The children are invented — no real student appears here.
///
/// The marks are chosen to exercise every state the grid has to draw: graded,
/// absent, missing, pending, late with a penalty, and extra credit carrying a
/// student above 100%.
///
/// It refuses to run against a database that already holds a school, so it can
/// never overwrite real grades.
export async function seedDemoSchool(prisma: PrismaClient) {
  if ((await prisma.school.count()) > 0) {
    console.log("A school already exists — seed skipped.");
    return { seeded: false };
  }

  const password = await bcrypt.hash("gradebook123", 12);

  const school = await prisma.school.create({
    data: { name: "Duc in Altum", timezone: "America/Chicago" },
  });
  await prisma.$transaction((tx) => seedSchoolDefaults(tx, school.id));

  const [admin, teacher, parent, teacherParent] = await Promise.all([
    prisma.user.create({
      data: {
        schoolId: school.id,
        username: "admin",
        email: "admin@ducinaltum.academy",
        firstName: "Avery",
        lastName: "Brooks",
        role: "ADMIN",
        passwordHash: password,
        preferences: { create: {} },
      },
    }),
    prisma.user.create({
      data: {
        schoolId: school.id,
        username: "teacher",
        email: "teacher@ducinaltum.academy",
        firstName: "Lindsay",
        lastName: "Stehno",
        role: "TEACHER",
        passwordHash: password,
        preferences: { create: { pendingAfterDays: 2 } },
      },
    }),
    prisma.user.create({
      data: {
        schoolId: school.id,
        username: "parent",
        email: "parent@example.com",
        firstName: "Thomas",
        lastName: "Ward",
        role: "PARENT",
        passwordHash: password,
        preferences: { create: {} },
      },
    }),
    /// A teacher whose own daughter is at the school — and in the class she
    /// teaches. Role says what job somebody does; guardianship says whose parent
    /// they are, and a small school is full of people who are both. Her account
    /// carries a staff view and a parents view at once.
    prisma.user.create({
      data: {
        schoolId: school.id,
        username: "teacherparent",
        email: "teacherparent@ducinaltum.academy",
        firstName: "Maria",
        lastName: "Alcuin",
        role: "TEACHER",
        passwordHash: password,
        preferences: { create: {} },
      },
    }),
  ]);

  // Quarter 1 exactly as their gradebook prints it: 08/18/2026 - 10/16/2026.
  const term = await prisma.term.create({
    data: {
      schoolId: school.id,
      name: "Quarter 1",
      startDate: new Date("2026-08-18"),
      endDate: new Date("2026-10-16"),
      isCurrent: true,
    },
  });

  // The school calendar as printed: Tuesday and Thursday on campus, the rest of the
  // week at home, with the year's closures and events.
  await prisma.schoolYear.create({ data: dia2026YearData(school.id) });

  const students = await Promise.all(
    (
      [
        ["Ward", "Eleanor"],
        ["Ward", "Peter"],
        ["Alcuin", "Beatrice"],
        ["Chesterton", "Frances"],
        ["Undset", "Sigrid"],
      ] as [string, string][]
    ).map(([lastName, firstName], index) =>
      prisma.student.create({
        data: {
          schoolId: school.id,
          firstName,
          lastName,
          studentNumber: `DIA-${(index + 1).toString().padStart(3, "0")}`,
          gradeLevel: "3",
        },
      }),
    ),
  );

  // The parent account sees the two Ward children and nobody else.
  await prisma.guardianship.createMany({
    data: students
      .filter((s) => s.lastName === "Ward")
      .map((s) => ({
        guardianId: parent.id,
        studentId: s.id,
        relationship: "Father",
        isPrimary: true,
      })),
  });

  // And one of those children signs in for herself — the fourth layer of
  // account, seeing her own classes and nobody else's, not even her brother's.
  const eleanor = students.find((s) => s.firstName === "Eleanor")!;
  const student = await prisma.user.create({
    data: {
      schoolId: school.id,
      username: "student",
      email: "student@ducinaltum.academy",
      firstName: eleanor.firstName,
      lastName: eleanor.lastName,
      role: "STUDENT",
      studentId: eleanor.id,
      passwordHash: password,
      preferences: { create: { pendingDigest: "OFF" } },
    },
  });

  // Maria Alcuin is Beatrice's mother. She is put on one class below, so her
  // account has both halves of the app in it at once — and her daughter sits in
  // that class, which is exactly what happens in a school this size.
  await prisma.guardianship.create({
    data: {
      guardianId: teacherParent.id,
      studentId: students.find((s) => s.lastName === "Alcuin")!.id,
      relationship: "Mother",
      isPrimary: true,
    },
  });

  const scale = await prisma.gradingScale.findFirstOrThrow({
    where: { schoolId: school.id, isDefault: true },
  });

  /// The six classes the school actually runs for this grade, with their course
  /// codes, so a teacher can hold the two screens up against each other.
  const SUBJECTS: { name: string; courseId: string; weighted: boolean }[] = [
    { name: "History", courseId: "HIS26-3rd", weighted: true },
    { name: "Language Arts", courseId: "LA-3rd", weighted: true },
    { name: "Logic of English", courseId: "LOE26-EA1 (3rd)", weighted: false },
    { name: "LS Religion", courseId: "LSRel-26-3rd", weighted: true },
    { name: "Math with Confidence", courseId: "MWC-3rd", weighted: false },
    { name: "Science", courseId: "LSSCI-3rd", weighted: true },
  ];

  const categoryShape: Prisma.CategoryCreateWithoutGradebookInput[] = [
    { name: "Classwork", weight: 30, color: "#4a6b6d", position: 0, dropLowest: 1 },
    { name: "Quizzes/Projects", weight: 30, color: "#8a6e60", position: 1 },
    { name: "Tests", weight: 30, color: "#573e31", position: 2 },
    { name: "Participation", weight: 10, color: "#94b0b2", position: 3 },
  ];

  const day = (iso: string) => new Date(iso);

  for (const subject of SUBJECTS) {
    const section = await prisma.courseSection.create({
      data: {
        schoolId: school.id,
        name: subject.name,
        subject: subject.courseId,
        gradeLevel: "3",
        teachers: {
          create: [
            { teacherId: teacher.id, isPrimary: true },
            // She teaches Science alongside the lead teacher.
            ...(subject.name === "Science"
              ? [{ teacherId: teacherParent.id, isPrimary: false }]
              : []),
          ],
        },
        enrollments: { create: students.map((s) => ({ studentId: s.id })) },
      },
    });

    const gradebook = await prisma.gradebook.create({
      data: {
        schoolId: school.id,
        sectionId: section.id,
        termId: term.id,
        name: `${subject.name} — Quarter 1`,
        ownerId: teacher.id,
        gradingMode: subject.weighted ? "WEIGHTED_CATEGORIES" : "TOTAL_POINTS",
        scaleId: scale.id,
        publishGrades: subject.name !== "History",
        categories: { create: categoryShape },
      },
      include: { categories: true },
    });

    const category = (name: string) =>
      gradebook.categories.find((c) => c.name === name)?.id ?? null;

    // Only Religion gets a full term of work; the rest get enough to look real.
    const plan =
      subject.name === "LS Religion"
        ? [
            { name: "Catechism Quiz 1", categoryId: category("Quizzes/Projects"), pointsPossible: 100, dueOn: day("2026-08-27") },
            { name: "Catechism Quiz 2", categoryId: category("Quizzes/Projects"), pointsPossible: 100, dueOn: day("2026-09-10") },
            { name: "Copywork — Beatitudes", categoryId: category("Classwork"), pointsPossible: 20, dueOn: day("2026-09-03") },
            { name: "Narration", categoryId: category("Classwork"), pointsPossible: 20, dueOn: day("2026-09-17") },
            { name: "Unit 1 Test", categoryId: category("Tests"), pointsPossible: 100, dueOn: day("2026-09-24") },
            { name: "Recitation", categoryId: category("Participation"), pointsPossible: 10, dueOn: day("2026-09-15") },
            { name: "Saint Report (bonus)", categoryId: category("Quizzes/Projects"), pointsPossible: 0, isExtraCredit: true, dueOn: day("2026-09-18") },
            { name: "Unit 2 Test", categoryId: category("Tests"), pointsPossible: 100, dueOn: day("2026-10-08"), status: "DRAFT" as const },
          ]
        : [
            { name: "Week 1 Work", categoryId: category("Classwork"), pointsPossible: 20, dueOn: day("2026-08-28") },
            { name: "Week 2 Work", categoryId: category("Classwork"), pointsPossible: 20, dueOn: day("2026-09-04") },
            { name: "Quiz 1", categoryId: category("Quizzes/Projects"), pointsPossible: 50, dueOn: day("2026-09-11") },
            // Collected, nothing marked on it yet — see the sweep below.
            { name: "Week 3 Work", categoryId: category("Classwork"), pointsPossible: 20, dueOn: day("2026-09-18") },
          ];

    const assignments = await Promise.all(
      plan.map((assignment, index) =>
        prisma.assignment.create({
          data: { gradebookId: gradebook.id, position: index, ...assignment },
        }),
      ),
    );

    const codes = await prisma.gradeCode.findMany({ where: { schoolId: school.id } });
    const code = (short: string) => codes.find((c) => c.code === short)?.id ?? null;

    /// One row per assignment, one column per student, in roster order. `null`
    /// leaves the cell empty — not every piece of work has been marked.
    const marks: Record<string, (number | string | null)[]> =
      subject.name === "LS Religion"
        ? {
            "Catechism Quiz 1": [100, 100, 100, 93, 87],
            "Catechism Quiz 2": [100, 100, 81, 93, 93],
            "Copywork — Beatitudes": [19, 20, "MWP", 18, 17],
            Narration: [20, "ABS", 18, "GP", 19],
            "Unit 1 Test": [96, 88, 74, 91, 100],
            Recitation: [10, 9, 8, 10, "REDO"],
            "Saint Report (bonus)": [6, null, null, 4, null],
          }
        : {
            "Week 1 Work": [18, 20, 15, 19, 17],
            "Week 2 Work": [20, 17, "MWA", 18, "GP"],
            "Quiz 1": [46, 50, 38, 44, 49],
          };

    for (const assignment of assignments) {
      const row = marks[assignment.name];
      if (!row) continue;

      for (const [index, mark] of row.entries()) {
        if (mark === null) continue;
        const isCode = typeof mark === "string";

        const score = await prisma.score.create({
          data: {
            assignmentId: assignment.id,
            studentId: students[index].id,
            points: isCode ? null : String(mark),
            codeId: isCode ? code(mark) : null,
            isPending: mark === "GP",
            pendingSince: mark === "GP" ? new Date(Date.now() - 9 * 86_400_000) : null,
          },
        });

        await prisma.scoreEvent.create({
          data: {
            scoreId: score.id,
            actorId: teacher.id,
            source: "MANUAL",
            toPoints: isCode ? null : String(mark),
            toCode: isCode ? String(mark) : null,
          },
        });
      }
    }

    // One class ends the term properly, so the final-grade screen has something
    // in it: a remark for everybody and one override with a reason.
    if (subject.name === "LS Religion") {
      await prisma.finalGrade.createMany({
        data: students.map((student, index) => ({
          gradebookId: gradebook.id,
          studentId: student.id,
          remark: [
            "A thoughtful term. Her narrations have grown noticeably longer and steadier.",
            "Steady, careful work throughout. Recitation is his strength.",
            "The quiz marks do not reflect what she knows aloud; keep working on written recall.",
            "Attentive and kind in discussion. One piece of copywork still outstanding.",
            "Excellent term. Ready for harder material.",
          ][index],
          ...(index === 2
            ? {
                overridePercent: "80",
                overrideReason: "Missed a fortnight ill; the written work since has been solid.",
              }
            : {}),
          isReleased: true,
          updatedById: teacher.id,
        })),
      });
    }
  }

  // Two columns are left handed in and not marked, so the pending queue, the
  // badge on the launcher and the digest email all have something real in them
  // from the first run — one collected this week, one that has sat too long.
  for (const [className, daysAgo] of [
    ["Language Arts", 4],
    ["Math with Confidence", 9],
  ] as const) {
    await prisma.assignment.updateMany({
      where: { name: "Week 3 Work", gradebook: { section: { name: className } } },
      data: { pendingSince: new Date(Date.now() - daysAgo * 86_400_000) },
    });
  }

  // A shared template, so "preload assignments with weights" has something to
  // preload from on the very first run.
  await prisma.gradebook.create({
    data: {
      schoolId: school.id,
      name: "Template — Quarter (30/30/30/10)",
      isTemplate: true,
      isShared: true,
      ownerId: admin.id,
      scaleId: scale.id,
      categories: { create: categoryShape },
    },
  });

  console.log(`Seeded ${school.name}: ${SUBJECTS.length} classes, ${students.length} students.`);
  console.log(`  admin:   ${admin.username} / gradebook123`);
  console.log(`  teacher: ${teacher.username} / gradebook123`);
  console.log(`  parent:  ${parent.username} / gradebook123`);
  console.log(`  student: ${student.username} / gradebook123`);
  console.log(`  teacher + parent: ${teacherParent.username} / gradebook123`);

  return { seeded: true, classes: SUBJECTS.length, students: students.length };
}
