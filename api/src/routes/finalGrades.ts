import { z } from "zod";
import { Prisma } from "@prisma/client";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { prisma } from "../lib/prisma.js";
import { errorSchema, idParam } from "../lib/http.js";
import { gradeSchema, studentSchema } from "../lib/schemas.js";
import { requireGradebook, requireStaff } from "../lib/access.js";
import { loadGrid } from "../lib/grid.js";
import { letterFor } from "../lib/grades.js";
import { badRequest } from "../lib/errors.js";

const finalGradeSchema = z.object({
  student: studentSchema,
  /// What the marks add up to, untouched.
  calculated: gradeSchema,
  /// What the teacher decided instead, when they decided something else.
  overridePercent: z.number().nullable(),
  overrideLetter: z.string().nullable(),
  overrideReason: z.string().nullable(),
  remark: z.string().nullable(),
  isReleased: z.boolean(),
  /// The grade that actually goes out: the override if there is one, else the
  /// calculated result.
  effectivePercent: z.number().nullable(),
  effectiveLetter: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

/// Closing out a term. The calculated grade is never edited — an override sits
/// beside it, with a reason, so the arithmetic and the judgement stay legible as
/// separate things.
export const finalGradeRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  app.get(
    "/gradebooks/:id/final-grades",
    {
      schema: {
        tags: ["final grades"],
        summary: "Every student's final grade and remark for this gradebook",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: {
          200: z.object({ finalGrades: z.array(finalGradeSchema) }),
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request) => {
      // The class's final grades, overrides and half-written remarks are the
      // teacher's working sheet. A family sees one released grade, through
      // /family/students/:id/gradebooks/:gradebookId, and nothing else.
      requireStaff(request.caller);
      const gradebook = await requireGradebook(request.caller, request.params.id);

      const [grid, stored, scale] = await Promise.all([
        loadGrid({ gradebookId: gradebook.id }),
        prisma.finalGrade.findMany({ where: { gradebookId: gradebook.id } }),
        gradebook.scaleId
          ? prisma.gradingScale.findUnique({
              where: { id: gradebook.scaleId },
              include: { bands: true },
            })
          : null,
      ]);

      const bands = (scale?.bands ?? []).map((b) => ({
        letter: b.letter,
        minPercent: Number(b.minPercent),
      }));
      const byStudent = new Map(stored.map((row) => [row.studentId, row]));

      return {
        finalGrades: grid.rows.map((row) => {
          const record = byStudent.get(row.student.id);
          const overridePercent =
            record?.overridePercent === undefined || record?.overridePercent === null
              ? null
              : Number(record.overridePercent);

          const effectivePercent = overridePercent ?? row.grade.percent;

          return {
            student: row.student,
            calculated: row.grade,
            overridePercent,
            overrideLetter: record?.overrideLetter ?? null,
            overrideReason: record?.overrideReason ?? null,
            remark: record?.remark ?? null,
            isReleased: record?.isReleased ?? false,
            effectivePercent,
            effectiveLetter:
              record?.overrideLetter ?? letterFor(effectivePercent, bands) ?? row.grade.letter,
            updatedAt: record?.updatedAt.toISOString() ?? null,
          };
        }),
      };
    },
  );

  app.put(
    "/gradebooks/:id/final-grades/:studentId",
    {
      schema: {
        tags: ["final grades"],
        summary: "Set a final grade override, a remark, or both",
        description:
          "Send null to clear a field. Releasing is what makes the remark and the override visible to the family; until then the teacher is still writing.",
        security: [{ bearerAuth: [] }],
        params: idParam.extend({ studentId: z.string().uuid() }),
        body: z.object({
          overridePercent: z.number().min(0).max(1000).nullable().optional(),
          overrideLetter: z.string().max(4).nullable().optional(),
          overrideReason: z.string().max(500).nullable().optional(),
          remark: z.string().max(4000).nullable().optional(),
          isReleased: z.boolean().optional(),
        }),
        response: { 200: finalGradeSchema, 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const gradebook = await requireGradebook(request.caller, request.params.id, { write: true });
      const { studentId } = request.params;

      if (!gradebook.sectionId) throw badRequest("A template has no students to grade");

      const enrolled = await prisma.enrollment.count({
        where: { sectionId: gradebook.sectionId, studentId, droppedOn: null },
      });
      if (enrolled === 0) throw badRequest("That student is not in this class");

      const { overridePercent, ...rest } = request.body;
      const data = {
        ...rest,
        ...(overridePercent === undefined
          ? {}
          : {
              overridePercent:
                overridePercent === null ? null : new Prisma.Decimal(overridePercent),
            }),
        updatedById: request.caller.id,
      };

      await prisma.finalGrade.upsert({
        where: { gradebookId_studentId: { gradebookId: gradebook.id, studentId } },
        create: { gradebookId: gradebook.id, studentId, ...data },
        update: data,
      });

      // Answer with the same shape the list returns, so the screen can drop the
      // row straight back in without a refetch.
      const [grid, record, scale] = await Promise.all([
        loadGrid({ gradebookId: gradebook.id, onlyStudentIds: [studentId] }),
        prisma.finalGrade.findUniqueOrThrow({
          where: { gradebookId_studentId: { gradebookId: gradebook.id, studentId } },
        }),
        gradebook.scaleId
          ? prisma.gradingScale.findUnique({
              where: { id: gradebook.scaleId },
              include: { bands: true },
            })
          : null,
      ]);

      const row = grid.rows[0];
      const bands = (scale?.bands ?? []).map((b) => ({
        letter: b.letter,
        minPercent: Number(b.minPercent),
      }));
      const percent = record.overridePercent === null ? null : Number(record.overridePercent);
      const effectivePercent = percent ?? row?.grade.percent ?? null;

      return {
        student: row.student,
        calculated: row.grade,
        overridePercent: percent,
        overrideLetter: record.overrideLetter,
        overrideReason: record.overrideReason,
        remark: record.remark,
        isReleased: record.isReleased,
        effectivePercent,
        effectiveLetter:
          record.overrideLetter ?? letterFor(effectivePercent, bands) ?? row?.grade.letter ?? null,
        updatedAt: record.updatedAt.toISOString(),
      };
    },
  );

  app.post(
    "/gradebooks/:id/final-grades/release",
    {
      schema: {
        tags: ["final grades"],
        summary: "Release every final grade and remark in this gradebook to families",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({ isReleased: z.boolean().default(true) }),
        response: { 200: z.object({ released: z.number() }), 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const gradebook = await requireGradebook(request.caller, request.params.id, { write: true });
      const { count } = await prisma.finalGrade.updateMany({
        where: { gradebookId: gradebook.id },
        data: { isReleased: request.body.isReleased },
      });
      return { released: count };
    },
  );
};
