import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { prisma } from "../lib/prisma.js";
import { errorSchema, idParam } from "../lib/http.js";
import {
  isAdmin,
  requireAdmin,
  requireGradebook,
  studentIdsForFamily,
} from "../lib/access.js";
import { loadGrid } from "../lib/grid.js";
import { periodForBook, termPeriod, termWhere } from "../lib/period.js";
import { forbidden, notFound } from "../lib/errors.js";
import {
  dateText,
  fileName,
  headerRow,
  markText,
  newWorkbook,
  percentCell,
  sendWorkbook,
  sheetName,
  titleBlock,
  XLSX_MIME,
} from "../lib/report.js";

/* Reports: the same numbers the screens show, in a file somebody can keep, print
   or hand to the next school. Each one is scoped exactly like the screen it comes
   from — an export is not a way around who may see what, so every route here
   asks the same access helpers the rest of the API does. */
export const reportRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  // --- One class, every mark ------------------------------------------------

  app.get(
    "/reports/gradebooks/:id/grades.xlsx",
    {
      schema: {
        tags: ["reports"],
        summary: "Every mark in one gradebook, with the grade each adds up to",
        description:
          "Three sheets: the grid as it is on screen, the category breakdown behind each grade, and the final grades with their remarks. For the teachers of the class and for administrators.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        produces: [XLSX_MIME],
        response: { 403: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      // Write access, not read: this is the whole class's marks in one file.
      const gradebook = await requireGradebook(request.caller, request.params.id, { write: true });

      const [grid, finalGrades, school, section] = await Promise.all([
        loadGrid({ gradebookId: gradebook.id }),
        prisma.finalGrade.findMany({ where: { gradebookId: gradebook.id } }),
        prisma.school.findUniqueOrThrow({ where: { id: request.caller.schoolId } }),
        gradebook.sectionId
          ? prisma.courseSection.findUnique({
              where: { id: gradebook.sectionId },
              include: { teachers: { include: { teacher: true } } },
            })
          : null,
      ]);

      const teachers = (section?.teachers ?? [])
        .map((t) => `${t.teacher.firstName} ${t.teacher.lastName}`)
        .join(", ");
      const workbook = newWorkbook(school.name);

      // Sheet 1: the grid, as the teacher sees it.
      const grades = workbook.addWorksheet(sheetName("Grades"));
      titleBlock(grades, gradebook.name, [
        [section?.name, gradebook.term?.name].filter(Boolean).join(" · "),
        teachers ? `Teacher: ${teachers}` : "",
        `Exported ${dateText(new Date())}`,
      ].filter(Boolean) as string[]);

      headerRow(
        grades,
        [
          "Student",
          "Number",
          ...grid.assignments.map((a) => a.name),
          "Percent",
          "Letter",
          "Missing",
          "Pending",
        ],
        [28, 12],
      );
      // The line every teacher checks first: what each column is out of.
      const outOf = grades.addRow([
        "Points possible",
        "",
        ...grid.assignments.map((a) => (a.isExtraCredit ? "extra" : a.pointsPossible)),
      ]);
      outOf.font = { italic: true, color: { argb: "FF64748B" } };

      for (const row of grid.rows) {
        const byAssignment = new Map(row.scores.map((s) => [s.assignmentId, s]));
        grades.addRow([
          row.student.displayName,
          row.student.studentNumber ?? "",
          ...grid.assignments.map((a) => markText(byAssignment.get(a.id))),
          percentCell(row.grade.percent),
          row.grade.letter ?? "",
          row.grade.missing,
          row.grade.pending,
        ]);
      }

      // Sheet 2: where each grade came from.
      const categories = workbook.addWorksheet(sheetName("Categories"));
      titleBlock(categories, `${gradebook.name} — how each grade adds up`, [
        gradebook.gradingMode === "WEIGHTED_CATEGORIES"
          ? grid.categories.map((c) => `${c.name} ${c.weight}%`).join(" · ")
          : "Total points — every point counts the same",
        "A category with nothing marked in it is left out, and the rest are scaled up.",
      ]);
      headerRow(
        categories,
        ["Student", ...grid.categories.map((c) => `${c.name} (${c.weight}%)`), "Percent"],
        [28],
      );
      for (const row of grid.rows) {
        const byCategory = new Map(row.grade.categories.map((c) => [c.categoryId, c]));
        categories.addRow([
          row.student.displayName,
          ...grid.categories.map((c) => percentCell(byCategory.get(c.id)?.percent ?? null)),
          percentCell(row.grade.percent),
        ]);
      }

      // Sheet 3: the teacher's last word.
      const finals = workbook.addWorksheet(sheetName("Final grades"));
      titleBlock(finals, `${gradebook.name} — final grades`, [
        "The calculated grade is never edited. An override sits beside it, with its reason.",
      ]);
      headerRow(
        finals,
        [
          "Student",
          "Calculated %",
          "Calculated letter",
          "Override %",
          "Override letter",
          "Reason",
          "Remark",
          "Released",
        ],
        [28, 14, 16, 12, 14, 34, 44, 10],
      );
      const storedByStudent = new Map(finalGrades.map((f) => [f.studentId, f]));
      for (const row of grid.rows) {
        const stored = storedByStudent.get(row.student.id);
        finals.addRow([
          row.student.displayName,
          percentCell(row.grade.percent),
          row.grade.letter ?? "",
          stored?.overridePercent === null || stored?.overridePercent === undefined
            ? ""
            : Number(stored.overridePercent),
          stored?.overrideLetter ?? "",
          stored?.overrideReason ?? "",
          stored?.remark ?? "",
          stored?.isReleased ? "yes" : "no",
        ]);
      }

      return sendWorkbook(
        reply,
        workbook,
        fileName(section?.name ?? gradebook.name, "grades"),
      );
    },
  );

  // --- One student, everything ---------------------------------------------

  app.get(
    "/reports/students/:id/transcript.xlsx",
    {
      schema: {
        tags: ["reports"],
        summary: "One student's whole record: every class, every mark",
        description:
          "For an administrator, the complete record. For a parent or a student, the same report narrowed to their own child and to gradebooks the teacher has published.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        querystring: z.object({ termId: z.string().uuid().optional() }),
        produces: [XLSX_MIME],
        response: { 403: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      const { caller } = request;
      const admin = isAdmin(caller);

      if (!admin) {
        const mine = await studentIdsForFamily(caller);
        if (!mine.includes(request.params.id)) {
          throw forbidden("That student's record is not yours to download");
        }
      }
      // A family's copy holds only what the teachers have published, exactly as
      // the family screens do.
      const publishedOnly = !admin;

      const student = await prisma.student.findFirst({
        where: { id: request.params.id, schoolId: caller.schoolId },
      });
      if (!student) throw notFound("Student");

      const [school, enrollments] = await Promise.all([
        prisma.school.findUniqueOrThrow({ where: { id: caller.schoolId } }),
        prisma.enrollment.findMany({
          where: { studentId: student.id },
          include: {
            section: {
              include: {
                teachers: { include: { teacher: true } },
                gradebooks: {
                  where: {
                    isTemplate: false,
                    ...termWhere(request.query.termId),
                    ...(publishedOnly ? { publishGrades: true } : {}),
                  },
                  include: { term: true },
                },
              },
            },
          },
        }),
      ]);

      const period = await termPeriod(request.query.termId);
      const classes = enrollments.flatMap((enrollment) =>
        enrollment.section.gradebooks.map((gradebook) => ({ enrollment, gradebook })),
      );
      classes.sort((a, b) => {
        const term = (a.gradebook.term?.startDate?.getTime() ?? 0) -
          (b.gradebook.term?.startDate?.getTime() ?? 0);
        return term !== 0 ? term : a.enrollment.section.name.localeCompare(b.enrollment.section.name);
      });

      const workbook = newWorkbook(school.name);
      const summary = workbook.addWorksheet(sheetName("Transcript"));
      titleBlock(summary, `${student.lastName}, ${student.preferredName ?? student.firstName}`, [
        school.name,
        [
          student.studentNumber ? `Student number ${student.studentNumber}` : "",
          student.gradeLevel ? `Grade ${student.gradeLevel}` : "",
        ]
          .filter(Boolean)
          .join(" · "),
        `Exported ${dateText(new Date())}`,
        publishedOnly ? "Published grades only." : "",
      ].filter(Boolean));

      headerRow(
        summary,
        [
          "Term",
          "Class",
          "Teacher",
          "Percent",
          "Letter",
          "Final %",
          "Final letter",
          "Remark",
          "Enrolled",
          "Dropped",
        ],
        [16, 24, 22, 10, 10, 10, 12, 44, 12, 12],
      );

      const marks = workbook.addWorksheet(sheetName("Marks"));
      titleBlock(marks, "Every mark, class by class", [
        "A blank mark has not been graded; a code says what happened instead.",
      ]);
      headerRow(
        marks,
        [
          "Term",
          "Class",
          "Category",
          "Assignment",
          "Due",
          "Points",
          "Out of",
          "Code",
          "Percent",
          "Comment",
        ],
        [16, 22, 18, 30, 12, 10, 10, 10, 10, 40],
      );

      for (const { enrollment, gradebook } of classes) {
        const grid = await loadGrid({
          gradebookId: gradebook.id,
          onlyStudentIds: [student.id],
          publishedOnly,
          period: periodForBook(gradebook, period),
        });
        const row = grid.rows[0];
        if (!row) continue;

        const stored = await prisma.finalGrade.findUnique({
          where: { gradebookId_studentId: { gradebookId: gradebook.id, studentId: student.id } },
        });
        // A remark the teacher has not released is not a remark yet; an admin
        // sees the working copy, a family does not.
        const showFinal = stored && (admin || stored.isReleased);

        summary.addRow([
          gradebook.term?.name ?? "",
          enrollment.section.name,
          enrollment.section.teachers
            .map((t) => `${t.teacher.firstName} ${t.teacher.lastName}`)
            .join(", "),
          percentCell(row.grade.percent),
          row.grade.letter ?? "",
          showFinal && stored.overridePercent !== null
            ? Number(stored.overridePercent)
            : percentCell(showFinal ? row.grade.percent : null),
          showFinal ? (stored.overrideLetter ?? row.grade.letter ?? "") : "",
          showFinal ? (stored.remark ?? "") : "",
          dateText(enrollment.enrolledOn),
          dateText(enrollment.droppedOn),
        ]);

        const categoryById = new Map(grid.categories.map((c) => [c.id, c.name]));
        const byAssignment = new Map(row.scores.map((s) => [s.assignmentId, s]));

        for (const assignment of grid.assignments) {
          const score = byAssignment.get(assignment.id);
          const points = score?.points ?? null;
          marks.addRow([
            gradebook.term?.name ?? "",
            enrollment.section.name,
            assignment.categoryId ? (categoryById.get(assignment.categoryId) ?? "") : "",
            assignment.name,
            dateText(assignment.dueOn),
            points ?? "",
            assignment.isExtraCredit ? "extra" : assignment.pointsPossible,
            score?.code ?? (assignment.isPending ? "handed in" : ""),
            points !== null && assignment.pointsPossible > 0
              ? Math.round((points / assignment.pointsPossible) * 1000) / 10
              : "",
            score?.comment ?? "",
          ]);
        }
      }

      if (classes.length === 0) {
        summary.addRow([
          publishedOnly ? "Nothing has been published for this student yet." : "No classes yet.",
        ]);
      }

      return sendWorkbook(
        reply,
        workbook,
        fileName(`${student.lastName}-${student.firstName}`, "transcript"),
      );
    },
  );

  // --- The school's roster --------------------------------------------------

  app.get(
    "/reports/students.xlsx",
    {
      schema: {
        tags: ["reports"],
        summary: "The full student roster, with guardians, logins and classes",
        description:
          "Administrators only: every student in the school, who may see their grades, whether they sign in themselves, and which classes they are in — plus a sheet of the classes themselves.",
        security: [{ bearerAuth: [] }],
        querystring: z.object({ includeInactive: z.coerce.boolean().default(false) }),
        produces: [XLSX_MIME],
        response: { 403: errorSchema },
      },
    },
    async (request, reply) => {
      requireAdmin(request.caller);

      const [school, students, sections] = await Promise.all([
        prisma.school.findUniqueOrThrow({ where: { id: request.caller.schoolId } }),
        prisma.student.findMany({
          where: {
            schoolId: request.caller.schoolId,
            isActive: request.query.includeInactive ? undefined : true,
          },
          include: {
            login: { select: { username: true, isActive: true } },
            guardians: { include: { guardian: true } },
            enrollments: {
              where: { droppedOn: null },
              include: { section: { select: { name: true } } },
            },
          },
          orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
        }),
        prisma.courseSection.findMany({
          where: { schoolId: request.caller.schoolId },
          include: {
            teachers: { include: { teacher: true } },
            _count: { select: { enrollments: { where: { droppedOn: null } } } },
          },
          orderBy: [{ name: "asc" }],
        }),
      ]);

      const workbook = newWorkbook(school.name);

      const roster = workbook.addWorksheet(sheetName("Students"));
      titleBlock(roster, `${school.name} — student roster`, [
        `${students.length} students · exported ${dateText(new Date())}`,
        "A guardian marked (no grades) is on the contact list but cannot see marks.",
      ]);
      headerRow(
        roster,
        [
          "Last name",
          "First name",
          "Preferred",
          "Number",
          "Grade",
          "Active",
          "Signs in as",
          "Guardians",
          "Classes",
        ],
        [18, 16, 14, 12, 8, 8, 28, 46, 40],
      );

      for (const student of students) {
        roster.addRow([
          student.lastName,
          student.firstName,
          student.preferredName ?? "",
          student.studentNumber ?? "",
          student.gradeLevel ?? "",
          student.isActive ? "yes" : "no",
          student.login?.username ?? "",
          student.guardians
            .map(
              (link) =>
                `${link.guardian.firstName} ${link.guardian.lastName} <${link.guardian.email}>` +
                (link.relationship ? ` (${link.relationship})` : "") +
                (link.canViewGrades ? "" : " (no grades)"),
            )
            .join("; "),
          student.enrollments.map((e) => e.section.name).join(", "),
        ]);
      }

      const classes = workbook.addWorksheet(sheetName("Classes"));
      titleBlock(classes, `${school.name} — classes`, [
        "A class with no teacher on it is visible to administrators only.",
      ]);
      headerRow(
        classes,
        ["Class", "Course code", "Grade", "Period", "Room", "Teachers", "Students", "Active"],
        [24, 18, 8, 10, 10, 30, 10, 8],
      );
      for (const section of sections) {
        classes.addRow([
          section.name,
          section.subject ?? "",
          section.gradeLevel ?? "",
          section.period ?? "",
          section.room ?? "",
          section.teachers
            .map((t) => `${t.teacher.firstName} ${t.teacher.lastName}`)
            .join(", "),
          section._count.enrollments,
          section.isActive ? "yes" : "no",
        ]);
      }

      return sendWorkbook(reply, workbook, fileName(school.name, "roster"));
    },
  );
};
