import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type ExcelJS from "exceljs";
import { prisma } from "../lib/prisma.js";
import { errorSchema, idParam } from "../lib/http.js";
import {
  isAdmin,
  isFamily,
  requireGradebook,
  requireStaff,
  sectionIdsForTeacher,
  studentIdsForFamily,
} from "../lib/access.js";
import { forbidden, notFound } from "../lib/errors.js";
import { periodForBook, termPeriod, termWhere } from "../lib/period.js";
import {
  SPECIAL_CODES,
  buildGradebookReport,
  findSpecialMarks,
  findUngraded,
  groupSpecialMarks,
  type GradebookReport,
} from "../lib/reportData.js";
import {
  XLSX_MIME,
  dateText,
  fileName,
  headerRow,
  newWorkbook,
  percentCell,
  sendWorkbook,
  sheetName,
  titleBlock,
} from "../lib/report.js";

/* The reports the school asked for, each in two forms: JSON for the Reports screen
   and the same rows as a spreadsheet. Both come from the finders in
   lib/reportData.ts, which decide who may see what. */

const specialQuery = z.object({
  /// Comma separated: MWP,MWA,MUR. Teachers and admins default to MWP, MWA, MUR;
  /// a family sees all five.
  codes: z.string().optional(),
  classId: z.string().uuid().optional(),
  studentId: z.string().uuid().optional(),
  teacherId: z.string().uuid().optional(),
  termId: z.string().uuid().optional(),
  groupBy: z.enum(["class", "student", "teacher"]).default("class"),
});

const specialRowSchema = z.object({
  scoreId: z.string(),
  studentId: z.string(),
  studentName: z.string(),
  classId: z.string().nullable(),
  className: z.string(),
  gradebookId: z.string(),
  gradebookName: z.string(),
  teacherIds: z.array(z.string()),
  teacherNames: z.array(z.string()),
  assignmentId: z.string(),
  assignmentName: z.string(),
  dueOn: z.string().nullable(),
  code: z.string(),
  codeLabel: z.string(),
  comment: z.string().nullable(),
  markedOn: z.string(),
  daysOutstanding: z.number(),
});

const markSchema = z.object({
  points: z.number().nullable(),
  /// Handed in late: `points` is before the school's late penalty.
  isLate: z.boolean(),
  percent: z.number().nullable(),
  code: z.string().nullable(),
  codeLabel: z.string().nullable(),
  comment: z.string().nullable(),
  state: z.enum(["graded", "coded", "handed-in", "not-graded"]),
});

const gradebookReportSchema = z.object({
  gradebookId: z.string(),
  gradebookName: z.string(),
  classId: z.string().nullable(),
  className: z.string(),
  termName: z.string().nullable(),
  teacherNames: z.array(z.string()),
  gradingMode: z.string(),
  categories: z.array(z.object({ name: z.string(), weight: z.number() })),
  assignments: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      category: z.string().nullable(),
      dueOn: z.string().nullable(),
      pointsPossible: z.number(),
      isExtraCredit: z.boolean(),
      average: z.number().nullable(),
    }),
  ),
  rows: z.array(
    z.object({
      studentId: z.string(),
      studentName: z.string(),
      marks: z.record(z.string(), markSchema),
      percent: z.number().nullable(),
      letter: z.string().nullable(),
      missing: z.number(),
      pending: z.number(),
    }),
  ),
  classAverage: z.number().nullable(),
});

const ungradedSchema = z.object({
  gradebookId: z.string(),
  gradebookName: z.string(),
  classId: z.string().nullable(),
  className: z.string(),
  assignmentId: z.string(),
  assignmentName: z.string(),
  dueOn: z.string().nullable(),
  handedIn: z.boolean(),
  roster: z.number(),
  withoutEntry: z.number(),
  students: z.array(z.string()),
});

const parseCodes = (text: string | undefined) =>
  text
    ? text
        .split(",")
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean)
    : undefined;

/// Excel refuses two sheets with the same name, and two classes can share one
/// (a class taught across terms), so a repeat gets a number.
function uniqueSheet(workbook: ExcelJS.Workbook, wanted: string) {
  const base = sheetName(wanted);
  let name = base;
  for (let n = 2; workbook.getWorksheet(name); n += 1) {
    name = `${base.slice(0, 31 - String(n).length - 1)} ${n}`;
  }
  return name;
}

const day = (iso: string | null) => (iso ? dateText(new Date(iso)) : "");

/// The students a teacher may run a student report for: anyone in a class they teach.
async function teacherCanSee(teacherId: string, studentId: string) {
  const mine = await sectionIdsForTeacher(teacherId);
  const n = await prisma.enrollment.count({ where: { studentId, sectionId: { in: mine } } });
  return n > 0;
}

export const reportViewRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  // --- Special marks --------------------------------------------------------

  async function specialData(
    caller: Parameters<typeof findSpecialMarks>[0],
    query: z.infer<typeof specialQuery>,
  ) {
    const codes = parseCodes(query.codes);
    const unknown = codes?.filter((c) => !(SPECIAL_CODES as readonly string[]).includes(c));
    if (unknown?.length) throw forbidden(`${unknown.join(", ")} is not a special-marks code`);
    const rows = await findSpecialMarks(caller, { ...query, codes });
    return { codes: codes ?? null, groups: groupSpecialMarks(rows, query.groupBy), total: rows.length };
  }

  app.get(
    "/reports/special-marks",
    {
      schema: {
        tags: ["reports"],
        summary: "Missing work, make-ups, incompletes and redos in one report",
        description:
          "MWP, MWA, MUR, INC and REDO. A family sees all five for their own children's published gradebooks; a teacher sees MWP, MWA and MUR for their own classes by default (ask for more with `codes`); an administrator sees the whole school. Group by class, student or teacher.",
        security: [{ bearerAuth: [] }],
        querystring: specialQuery,
        response: {
          200: z.object({
            codes: z.array(z.string()).nullable(),
            total: z.number(),
            groups: z.array(
              z.object({ key: z.string(), label: z.string(), rows: z.array(specialRowSchema) }),
            ),
          }),
          403: errorSchema,
        },
      },
    },
    async (request) => specialData(request.caller, request.query),
  );

  app.get(
    "/reports/special-marks.xlsx",
    {
      schema: {
        tags: ["reports"],
        summary: "The special-marks report as a spreadsheet",
        security: [{ bearerAuth: [] }],
        querystring: specialQuery,
        produces: [XLSX_MIME],
        response: { 403: errorSchema },
      },
    },
    async (request, reply) => {
      const data = await specialData(request.caller, request.query);
      const school = await prisma.school.findUniqueOrThrow({
        where: { id: request.caller.schoolId },
      });
      const workbook = newWorkbook(school.name);
      const sheet = workbook.addWorksheet(sheetName("Special marks"));
      titleBlock(sheet, "Special marks", [
        school.name,
        `Grouped by ${request.query.groupBy}`,
        `Exported ${dateText(new Date())}`,
      ]);
      headerRow(
        sheet,
        ["Group", "Student", "Class", "Teacher", "Assignment", "Due", "Code", "Meaning", "Days", "Remark"],
        [24, 24, 22, 22, 30, 12, 8, 24, 8, 40],
      );
      for (const group of data.groups) {
        for (const r of group.rows) {
          sheet.addRow([
            group.label,
            r.studentName,
            r.className,
            r.teacherNames.join(", "),
            r.assignmentName,
            day(r.dueOn),
            r.code,
            r.codeLabel,
            r.daysOutstanding,
            r.comment ?? "",
          ]);
        }
      }
      if (data.total === 0) sheet.addRow(["Nothing outstanding."]);
      return sendWorkbook(reply, workbook, fileName("special-marks", request.query.groupBy));
    },
  );

  // --- Assignments with no grade entry -------------------------------------

  const ungradedQuery = z.object({
    classId: z.string().uuid().optional(),
    includeNotDue: z.coerce.boolean().default(false),
  });

  app.get(
    "/reports/ungraded",
    {
      schema: {
        tags: ["reports"],
        summary: "Assignments that are in the gradebook but have no grade entry yet",
        description:
          "For teachers (their own classes) and administrators (all of them). Lists the students with nothing entered. Work not yet due is left out unless `includeNotDue` is set.",
        security: [{ bearerAuth: [] }],
        querystring: ungradedQuery,
        response: {
          200: z.object({ assignments: z.array(ungradedSchema) }),
          403: errorSchema,
        },
      },
    },
    async (request) => {
      requireStaff(request.caller);
      return { assignments: await findUngraded(request.caller, request.query) };
    },
  );

  app.get(
    "/reports/ungraded.xlsx",
    {
      schema: {
        tags: ["reports"],
        summary: "The assignment list report as a spreadsheet",
        security: [{ bearerAuth: [] }],
        querystring: ungradedQuery,
        produces: [XLSX_MIME],
        response: { 403: errorSchema },
      },
    },
    async (request, reply) => {
      requireStaff(request.caller);
      const assignments = await findUngraded(request.caller, request.query);
      const school = await prisma.school.findUniqueOrThrow({
        where: { id: request.caller.schoolId },
      });
      const workbook = newWorkbook(school.name);
      const sheet = workbook.addWorksheet(sheetName("Not graded"));
      titleBlock(sheet, "Assignments with no grade entry yet", [
        school.name,
        `Exported ${dateText(new Date())}`,
      ]);
      headerRow(
        sheet,
        ["Class", "Assignment", "Due", "Handed in", "Roster", "No entry", "Students"],
        [24, 30, 12, 10, 8, 10, 60],
      );
      for (const a of assignments) {
        sheet.addRow([
          a.className,
          a.assignmentName,
          day(a.dueOn),
          a.handedIn ? "yes" : "",
          a.roster,
          a.withoutEntry,
          a.students.join("; "),
        ]);
      }
      if (assignments.length === 0) sheet.addRow(["Everything due has a grade entered."]);
      return sendWorkbook(reply, workbook, fileName("not-graded"));
    },
  );

  // --- The class gradebook report ------------------------------------------

  function writeGradebookSheet(workbook: ExcelJS.Workbook, report: GradebookReport) {
    const matrix = workbook.addWorksheet(uniqueSheet(workbook, report.className));
    titleBlock(matrix, report.gradebookName, [
      [report.className, report.termName].filter(Boolean).join(" · "),
      report.teacherNames.length ? `Teacher: ${report.teacherNames.join(", ")}` : "",
      report.gradingMode === "WEIGHTED_CATEGORIES"
        ? report.categories.map((c) => `${c.name} ${c.weight}%`).join(" · ")
        : "Total points",
      `Exported ${dateText(new Date())}`,
    ].filter(Boolean) as string[]);

    headerRow(
      matrix,
      ["Student", ...report.assignments.map((a) => a.name), "Average", "Letter"],
      [28],
    );
    const dates = matrix.addRow(["Due", ...report.assignments.map((a) => day(a.dueOn)), "", ""]);
    dates.font = { italic: true, color: { argb: "FF64748B" } };
    const outOf = matrix.addRow([
      "Out of",
      ...report.assignments.map((a) => (a.isExtraCredit ? "extra" : a.pointsPossible)),
      "",
      "",
    ]);
    outOf.font = { italic: true, color: { argb: "FF64748B" } };

    for (const row of report.rows) {
      matrix.addRow([
        row.studentName,
        ...report.assignments.map((a) => {
          const m = row.marks[a.id];
          // Points and code can both be present (8/10 and MWP); show both.
          if (m.points !== null) {
            const late = m.isLate ? " late" : "";
            return m.code || late ? `${m.points}${late}${m.code ? ` ${m.code}` : ""}` : m.points;
          }
          return m.code ?? (m.state === "handed-in" ? "handed in" : "");
        }),
        percentCell(row.percent),
        row.letter ?? "",
      ]);
    }
    const avg = matrix.addRow([
      "Class average",
      ...report.assignments.map((a) => percentCell(a.average)),
      percentCell(report.classAverage),
      "",
    ]);
    avg.font = { bold: true };

    // The same marks, one per line, with the teacher's remarks.
    const detail = workbook.addWorksheet(uniqueSheet(workbook, `${report.className} detail`));
    headerRow(
      detail,
      ["Student", "Assignment", "Category", "Due", "Points", "Out of", "Percent", "Code", "Remark"],
      [26, 30, 18, 12, 9, 9, 9, 8, 50],
    );
    for (const row of report.rows) {
      for (const a of report.assignments) {
        const m = row.marks[a.id];
        detail.addRow([
          row.studentName,
          a.name,
          a.category ?? "",
          day(a.dueOn),
          m.points ?? "",
          a.isExtraCredit ? "extra" : a.pointsPossible,
          percentCell(m.percent),
          m.code ?? (m.state === "handed-in" ? "handed in" : m.isLate ? "late" : ""),
          m.comment ?? "",
        ]);
      }
    }
  }

  app.get(
    "/reports/gradebooks/:id/report",
    {
      schema: {
        tags: ["reports"],
        summary: "Every assignment for every student in a class, with averages",
        description:
          "Date, grade, code and the teacher's remark for each student on each assignment, each student's average by the gradebook's weights, and the class average on each assignment. For the class's teachers and administrators.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: { 200: gradebookReportSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const gradebook = await requireGradebook(request.caller, request.params.id, { write: true });
      return buildGradebookReport(gradebook.id);
    },
  );

  app.get(
    "/reports/gradebooks/:id/report.xlsx",
    {
      schema: {
        tags: ["reports"],
        summary: "The class gradebook report as a spreadsheet",
        security: [{ bearerAuth: [] }],
        params: idParam,
        produces: [XLSX_MIME],
        response: { 403: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      const gradebook = await requireGradebook(request.caller, request.params.id, { write: true });
      const [report, school] = await Promise.all([
        buildGradebookReport(gradebook.id),
        prisma.school.findUniqueOrThrow({ where: { id: request.caller.schoolId } }),
      ]);
      const workbook = newWorkbook(school.name);
      writeGradebookSheet(workbook, report);
      return sendWorkbook(reply, workbook, fileName(report.className, "gradebook-report"));
    },
  );

  // --- One student's gradebook report --------------------------------------

  const studentQuery = z.object({ termId: z.string().uuid().optional() });

  async function studentReport(
    caller: Parameters<typeof findSpecialMarks>[0],
    studentId: string,
    termId: string | undefined,
  ) {
    const student = await prisma.student.findFirst({
      where: { id: studentId, schoolId: caller.schoolId },
    });
    if (!student) throw notFound("Student");

    let sectionFilter: { in: string[] } | undefined;
    if (isFamily(caller)) {
      if (!(await studentIdsForFamily(caller)).includes(studentId)) {
        throw forbidden("That is not your student");
      }
    } else if (!isAdmin(caller)) {
      if (!(await teacherCanSee(caller.id, studentId))) throw forbidden("You do not teach that student");
      sectionFilter = { in: await sectionIdsForTeacher(caller.id) };
    }
    // A family reads what the teachers have published; staff read everything.
    const publishedOnly = isFamily(caller);

    const gradebooks = await prisma.gradebook.findMany({
      where: {
        schoolId: caller.schoolId,
        isTemplate: false,
        ...termWhere(termId),
        ...(publishedOnly ? { publishGrades: true } : {}),
        section: {
          ...(sectionFilter ? { id: sectionFilter } : {}),
          enrollments: { some: { studentId } },
        },
      },
      include: { term: true },
      orderBy: [{ term: { startDate: "desc" } }, { name: "asc" }],
    });

    const period = await termPeriod(termId);
    const classes = [];
    for (const gradebook of gradebooks) {
      const report = await buildGradebookReport(gradebook.id, {
        onlyStudentIds: [studentId],
        publishedOnly,
        period: periodForBook(gradebook, period),
      });
      const row = report.rows[0];
      if (!row) continue;
      classes.push({
        ...report,
        // Stripped to this child: their row, and no classmates' averages.
        assignments: report.assignments.map((a) => ({ ...a, average: null })),
        classAverage: null,
        notGraded: report.assignments
          .filter((a) => row.marks[a.id].state === "not-graded")
          .map((a) => a.name),
      });
    }
    return { student, classes };
  }

  const studentReportSchema = z.object({
    student: z.object({ id: z.string(), displayName: z.string() }),
    classes: z.array(gradebookReportSchema.extend({ notGraded: z.array(z.string()) })),
  });

  app.get(
    "/reports/students/:id/gradebook",
    {
      schema: {
        tags: ["reports"],
        summary: "A student's gradebook report: every class, every assignment",
        description:
          "Each class with every assignment's date, grade, code and teacher remark, the student's average by the class's weights, and the assignments that have no grade entry yet. A parent or student gets their own child's published gradebooks; a teacher gets the classes they teach; an administrator everything.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        querystring: studentQuery,
        response: { 200: studentReportSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const { student, classes } = await studentReport(
        request.caller,
        request.params.id,
        request.query.termId,
      );
      return {
        student: {
          id: student.id,
          displayName: `${student.lastName}, ${student.preferredName ?? student.firstName}`,
        },
        classes,
      };
    },
  );

  app.get(
    "/reports/students/:id/gradebook.xlsx",
    {
      schema: {
        tags: ["reports"],
        summary: "A student's gradebook report as a spreadsheet",
        security: [{ bearerAuth: [] }],
        params: idParam,
        querystring: studentQuery,
        produces: [XLSX_MIME],
        response: { 403: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      const { student, classes } = await studentReport(
        request.caller,
        request.params.id,
        request.query.termId,
      );
      const school = await prisma.school.findUniqueOrThrow({
        where: { id: request.caller.schoolId },
      });
      const workbook = newWorkbook(school.name);
      const summary = workbook.addWorksheet(sheetName("Summary"));
      titleBlock(summary, `${student.lastName}, ${student.preferredName ?? student.firstName}`, [
        school.name,
        `Exported ${dateText(new Date())}`,
        isFamily(request.caller) ? "Published grades only." : "",
      ].filter(Boolean));
      headerRow(
        summary,
        ["Class", "Term", "Teacher", "Average", "Letter", "Missing", "Not graded yet"],
        [24, 16, 24, 10, 8, 9, 50],
      );

      for (const report of classes) {
        const row = report.rows[0];
        summary.addRow([
          report.className,
          report.termName ?? "",
          report.teacherNames.join(", "),
          percentCell(row.percent),
          row.letter ?? "",
          row.missing,
          report.notGraded.join("; "),
        ]);

        const sheet = workbook.addWorksheet(uniqueSheet(workbook, report.className));
        headerRow(
          sheet,
          ["Due", "Category", "Assignment", "Points", "Out of", "Percent", "Code", "Remark"],
          [12, 18, 32, 9, 9, 9, 8, 50],
        );
        for (const a of report.assignments) {
          const m = row.marks[a.id];
          sheet.addRow([
            day(a.dueOn),
            a.category ?? "",
            a.name,
            m.points ?? "",
            a.isExtraCredit ? "extra" : a.pointsPossible,
            percentCell(m.percent),
            m.code ??
              (m.state === "handed-in"
                ? "handed in"
                : m.state === "not-graded"
                  ? "not graded yet"
                  : m.isLate
                    ? "late"
                    : ""),
            m.comment ?? "",
          ]);
        }
      }
      if (classes.length === 0) summary.addRow(["Nothing has been published for this student yet."]);

      return sendWorkbook(
        reply,
        workbook,
        fileName(`${student.lastName}-${student.firstName}`, "gradebook-report"),
      );
    },
  );
};
