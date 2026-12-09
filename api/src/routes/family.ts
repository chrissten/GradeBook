import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { prisma } from "../lib/prisma.js";
import { errorSchema, idParam } from "../lib/http.js";
import { gradeSchema, studentSchema } from "../lib/schemas.js";
import { serializeStudent } from "../lib/serialize.js";
import { studentIdsForFamily, worksOnSection } from "../lib/access.js";
import { loadGrid } from "../lib/grid.js";
import { periodForBook, termPeriod, termWhere } from "../lib/period.js";
import { badRequest, forbidden } from "../lib/errors.js";
import { addDays } from "../lib/calendar.js";
import { parseDay } from "../lib/attendance.js";
import { loadPlan } from "../lib/planDb.js";
import { forFamilies, publishedWeekStarts, withPublication } from "../lib/planPublication.js";
import { classTodo, todoStatus, workRecords } from "../lib/planTodo.js";
import { dayStamp } from "../lib/clock.js";
import { planDaySchema } from "./plans.js";
import { teacherName } from "../lib/teacherName.js";

/// What a parent or a student sees. Everything here is read-only and filtered
/// twice over: to the children this account is entitled to, and to the
/// gradebooks whose teacher has actually published them. An unpublished
/// gradebook does not appear at all — a family should never see a grade the
/// teacher is still in the middle of entering.
export const familyRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  app.get(
    "/family/students",
    {
      schema: {
        tags: ["family"],
        summary: "The children this account may see, with their published grades",
        security: [{ bearerAuth: [] }],
        querystring: z.object({ termId: z.string().uuid().optional() }),
        response: {
          200: z.object({
            students: z.array(
              z.object({
                student: studentSchema,
                classes: z.array(
                  z.object({
                    gradebookId: z.string(),
                    gradebookName: z.string(),
                    className: z.string().nullable(),
                    termName: z.string().nullable(),
                    teacherNames: z.array(z.string()),
                    grade: gradeSchema,
                  }),
                ),
              }),
            ),
          }),
          403: errorSchema,
        },
      },
    },
    async (request) => {
      const studentIds = await studentIdsForFamily(request.caller);
      if (studentIds.length === 0) {
        throw forbidden("No students are linked to this account");
      }

      const students = await prisma.student.findMany({
        where: { id: { in: studentIds } },
        orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      });

      const period = await termPeriod(request.query.termId);
      const out = [];
      for (const student of students) {
        const gradebooks = await prisma.gradebook.findMany({
          where: {
            schoolId: request.caller.schoolId,
            publishGrades: true,
            isTemplate: false,
            ...termWhere(request.query.termId),
            section: { enrollments: { some: { studentId: student.id, droppedOn: null } } },
          },
          include: {
            section: { include: { teachers: { include: { teacher: true } } } },
            term: true,
          },
        });

        const classes = [];
        for (const gradebook of gradebooks) {
          const grid = await loadGrid({
            gradebookId: gradebook.id,
            onlyStudentIds: [student.id],
            publishedOnly: true,
            period: periodForBook(gradebook, period),
          });
          const row = grid.rows[0];
          if (!row) continue;

          classes.push({
            gradebookId: gradebook.id,
            gradebookName: gradebook.name,
            className: gradebook.section?.name ?? null,
            termName: gradebook.term?.name ?? null,
            teacherNames: (gradebook.section?.teachers ?? []).map(
              (t) => teacherName(t.teacher),
            ),
            grade: row.grade,
          });
        }

        out.push({ student: serializeStudent(student), classes });
      }

      return { students: out };
    },
  );

  app.get(
    "/family/children",
    {
      schema: {
        tags: ["family"],
        summary: "Just the children this account may see",
        description: "A student login gets exactly one: themselves. A parent gets their own children and nobody else's.",
        security: [{ bearerAuth: [] }],
        response: { 200: z.object({ students: z.array(studentSchema) }), 403: errorSchema },
      },
    },
    async (request) => {
      const studentIds = await studentIdsForFamily(request.caller);
      if (studentIds.length === 0) throw forbidden("No students are linked to this account");
      const students = await prisma.student.findMany({
        where: { id: { in: studentIds }, schoolId: request.caller.schoolId },
        orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      });
      return { students: students.map(serializeStudent) };
    },
  );

  app.get(
    "/family/students/:id/plan",
    {
      schema: {
        tags: ["family"],
        summary: "One child's lesson plans, class by class, for a few weeks",
        description:
          "Every active class the child is in, each with its plan day by day from `from` to `to` (at most nine weeks). Only the weeks the teacher has published carry any lines; a draft week comes back with the calendar and nothing in it. The exception is a class the caller works on (an administrator, or a teacher of that class who is also this child's parent): there the whole plan comes back, drafts marked `published: false`, and `canSeeDrafts` is true. A parent may ask for their own children and a student only for themselves, never a sibling.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        querystring: z.object({
          from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        }),
        response: {
          200: z.object({
            student: studentSchema,
            classes: z.array(
              z.object({
                classId: z.string(),
                className: z.string(),
                teacherNames: z.array(z.string()),
                canSeeDrafts: z.boolean(),
                days: z.array(planDaySchema),
              }),
            ),
          }),
          400: errorSchema,
          403: errorSchema,
        },
      },
    },
    async (request) => {
      const studentIds = await studentIdsForFamily(request.caller);
      if (!studentIds.includes(request.params.id)) {
        throw forbidden("That student is not linked to this account");
      }
      const { from, to } = request.query;
      parseDay(from);
      parseDay(to);
      if (to < from) throw badRequest("`to` has to be on or after `from`");
      if (addDays(from, 62) < to) throw badRequest("Ask for at most nine weeks at a time");

      const student = await prisma.student.findFirstOrThrow({
        where: { id: request.params.id, schoolId: request.caller.schoolId },
      });
      const sections = await prisma.courseSection.findMany({
        where: {
          schoolId: request.caller.schoolId,
          isActive: true,
          enrollments: { some: { studentId: student.id, droppedOn: null } },
        },
        include: { teachers: { include: { teacher: true } } },
        orderBy: { name: "asc" },
      });

      const classes = [];
      for (const section of sections) {
        const loaded = await loadPlan(request.caller.schoolId, section.id, from, to);
        const marked = withPublication(loaded, await publishedWeekStarts(section.id, from, to));
        const sees = worksOnSection(request.caller, section);
        classes.push({
          classId: section.id,
          className: section.name,
          teacherNames: section.teachers.map((t) => teacherName(t.teacher)),
          canSeeDrafts: sees,
          days: sees ? marked : forFamilies(marked),
        });
      }
      return { student: serializeStudent(student), classes };
    },
  );

  app.get(
    "/family/todo",
    {
      schema: {
        tags: ["family"],
        summary: "What each child has to do, across all their classes, from `from` to `to`",
        description:
          "One list per child this account may see (a parent: their own children; a student: only themselves), drawn from the published lesson plans. Homework appears on the day it is checked or handed in, with the day it was assigned; work that is never checked appears on the day it is assigned; tests and the reading, writing, preparing and reviewing a teacher lists appear on their own days. A draft week contributes nothing, except in a class the caller also teaches (a teacher who is a parent there), where it is included and marked `draft`. Homework and tests the gradebook follows carry a `status` from the child's mark and hand-ins: GRADED or MISSING (with the mark, only from a gradebook whose grades are published), HANDED_IN, or NOT_IN once the day has passed with neither. `today` is the school's date. At most 62 days, so a page can ask for the last few weeks as well as the next.",
        security: [{ bearerAuth: [] }],
        querystring: z.object({
          from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        }),
        response: {
          200: z.object({
            children: z.array(
              z.object({
                student: studentSchema,
                items: z.array(
                  z.object({
                    date: z.string(),
                    classId: z.string(),
                    className: z.string(),
                    kind: z.enum(["TOPIC", "ACTIVITY", "TEST", "READ", "REVIEW", "WRITE", "PREPARE", "WORK", "CHECK", "DUE", "NOTE"]),
                    title: z.string(),
                    detail: z.string().nullable(),
                    count: z.number().nullable(),
                    assignedOn: z.string().nullable(),
                    draft: z.boolean(),
                    status: z
                      .object({
                        state: z.enum(["GRADED", "MISSING", "HANDED_IN", "NOT_IN"]),
                        mark: z.string().nullable(),
                        gradebookId: z.string().nullable(),
                        handedInAt: z.string().nullable(),
                      })
                      .nullable(),
                  }),
                ),
              }),
            ),
            today: z.string(),
          }),
          400: errorSchema,
          403: errorSchema,
        },
      },
    },
    async (request) => {
      const studentIds = await studentIdsForFamily(request.caller);
      if (studentIds.length === 0) throw forbidden("No students are linked to this account");
      const { from, to } = request.query;
      parseDay(from);
      parseDay(to);
      if (to < from) throw badRequest("`to` has to be on or after `from`");
      if (addDays(from, 62) < to) throw badRequest("Ask for at most two months at a time");
      const school = await prisma.school.findUniqueOrThrow({ where: { id: request.caller.schoolId }, select: { timezone: true } });
      const today = dayStamp(school.timezone);

      const students = await prisma.student.findMany({
        where: { id: { in: studentIds }, schoolId: request.caller.schoolId },
        orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      });
      const children = [];
      for (const student of students) {
        const sections = await prisma.courseSection.findMany({
          where: {
            schoolId: request.caller.schoolId,
            isActive: true,
            enrollments: { some: { studentId: student.id, droppedOn: null } },
          },
          include: { teachers: true },
          orderBy: { name: "asc" },
        });
        const items = [];
        for (const section of sections) {
          const listed = await classTodo(
            request.caller.schoolId,
            { classId: section.id, className: section.name, canSeeDrafts: worksOnSection(request.caller, section) },
            from,
            to,
          );
          const records = await workRecords(student.id, section.id, listed.map((i) => i.planKey).filter((k): k is string => !!k));
          for (const item of listed) {
            items.push({ ...item, status: todoStatus(item, (item.planKey && records.get(item.planKey)) || [], today) });
          }
        }
        items.sort((a, b) => a.date.localeCompare(b.date) || a.className.localeCompare(b.className));
        children.push({ student: serializeStudent(student), items });
      }
      return { children, today };
    },
  );

  app.get(
    "/family/students/:id/gradebooks/:gradebookId",
    {
      schema: {
        tags: ["family"],
        summary: "One child's marks in one class",
        security: [{ bearerAuth: [] }],
        params: idParam.extend({ gradebookId: z.string().uuid() }),
        response: {
          200: z.object({
            student: studentSchema,
            gradebookName: z.string(),
            className: z.string().nullable(),
            /// The class itself, for its resources.
            classId: z.string().nullable(),
            grade: gradeSchema,
            /// Present only once the teacher has released it.
            finalGrade: z
              .object({
                percent: z.number().nullable(),
                letter: z.string().nullable(),
                remark: z.string().nullable(),
              })
              .nullable(),
            assignments: z.array(
              z.object({
                id: z.string(),
                name: z.string(),
                categoryId: z.string().nullable(),
                pointsPossible: z.number(),
                isExtraCredit: z.boolean(),
                dueOn: z.string().nullable(),
                points: z.number().nullable(),
                isLate: z.boolean(),
                code: z.string().nullable(),
                comment: z.string().nullable(),
                /// The teacher has the work and has not marked it yet.
                isPending: z.boolean(),
              }),
            ),
          }),
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request) => {
      const studentIds = await studentIdsForFamily(request.caller);
      if (!studentIds.includes(request.params.id)) {
        throw forbidden("That student is not linked to this account");
      }

      const gradebook = await prisma.gradebook.findFirst({
        where: {
          id: request.params.gradebookId,
          schoolId: request.caller.schoolId,
          publishGrades: true,
          section: { enrollments: { some: { studentId: request.params.id, droppedOn: null } } },
        },
        include: { section: true },
      });
      if (!gradebook) throw forbidden("Those grades are not published");

      const grid = await loadGrid({
        gradebookId: gradebook.id,
        onlyStudentIds: [request.params.id],
        publishedOnly: true,
      });
      const row = grid.rows[0];
      if (!row) throw forbidden("That student is not in this class");

      const scoreByAssignment = new Map(row.scores.map((s) => [s.assignmentId, s]));

      // A remark a teacher is still drafting is not a remark; only a released
      // final grade crosses to the family side.
      const released = await prisma.finalGrade.findUnique({
        where: {
          gradebookId_studentId: { gradebookId: gradebook.id, studentId: request.params.id },
        },
      });

      return {
        student: row.student,
        gradebookName: gradebook.name,
        className: gradebook.section?.name ?? null,
        classId: gradebook.section?.id ?? null,
        grade: row.grade,
        finalGrade:
          released?.isReleased === true
            ? {
                percent:
                  released.overridePercent === null
                    ? row.grade.percent
                    : Number(released.overridePercent),
                letter: released.overrideLetter ?? row.grade.letter,
                remark: released.remark,
              }
            : null,
        assignments: grid.assignments.map((assignment) => {
          const score = scoreByAssignment.get(assignment.id);
          return {
            id: assignment.id,
            name: assignment.name,
            categoryId: assignment.categoryId,
            pointsPossible: assignment.pointsPossible,
            isExtraCredit: assignment.isExtraCredit,
            dueOn: assignment.dueOn,
            points: score?.points ?? null,
            isLate: score?.isLate ?? false,
            code: score?.code ?? null,
            comment: score?.comment ?? null,
            isPending: assignment.isPending,
          };
        }),
      };
    },
  );
};
