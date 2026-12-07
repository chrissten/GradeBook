import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { prisma } from "../lib/prisma.js";
import { errorSchema, idParam } from "../lib/http.js";
import { gridSchema, scoreSchema } from "../lib/schemas.js";
import { serializeScore } from "../lib/serialize.js";
import {
  isAdmin,
  isFamily,
  requireGradebook,
  requireStaff,
  sectionIdsForTeacher,
  studentIdsForFamily,
} from "../lib/access.js";
import { loadGrid } from "../lib/grid.js";
import { DAY_PATTERN, periodFrom } from "../lib/period.js";
import { writeScores } from "../lib/scores.js";
import { notFound } from "../lib/errors.js";

const scoreWriteSchema = z.object({
  assignmentId: z.string().uuid(),
  studentId: z.string().uuid(),
  /// Above the points possible is allowed and meant: that is extra credit.
  /// Omit the field to leave it alone; send null to clear it.
  points: z.number().min(0).max(100_000).nullable().optional(),
  codeId: z.string().uuid().nullable().optional(),
  comment: z.string().max(2000).nullable().optional(),
  /// Handed in late: the school's late penalty comes off the points. Ignored without points.
  isLate: z.boolean().optional(),
  /// Why, when the code needs an administrator's approval (EX).
  reason: z.string().max(2000).nullable().optional(),
});

const pendingAssignmentSchema = z.object({
  assignmentId: z.string(),
  gradebookId: z.string(),
  gradebookName: z.string(),
  className: z.string().nullable(),
  assignmentName: z.string(),
  dueOn: z.string().nullable(),
  pendingSince: z.string().nullable(),
  daysPending: z.number(),
  /// How far through the marking this one is.
  marked: z.number(),
  roster: z.number(),
});

const pendingItemSchema = z.object({
  scoreId: z.string(),
  gradebookId: z.string(),
  gradebookName: z.string(),
  className: z.string().nullable(),
  assignmentId: z.string(),
  assignmentName: z.string(),
  dueOn: z.string().nullable(),
  studentId: z.string(),
  studentName: z.string(),
  code: z.string().nullable(),
  pendingSince: z.string().nullable(),
  daysPending: z.number(),
});

export const scoreRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  app.get(
    "/gradebooks/:id/grid",
    {
      schema: {
        tags: ["scores"],
        summary: "The grid: roster, assignments, every mark, and the grade each adds up to",
        security: [{ bearerAuth: [] }],
        params: idParam,
        querystring: z.object({
          from: z.string().regex(DAY_PATTERN).optional(),
          to: z.string().regex(DAY_PATTERN).optional(),
        }),
        response: { 200: gridSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const gradebook = await requireGradebook(request.caller, request.params.id);
      const family = isFamily(request.caller);

      // A teacher gets the whole grid. A family gets the same screen narrowed to
      // their own children — one row, not the class's: being allowed into a
      // published gradebook is not permission to read everybody else's marks.
      return loadGrid({
        gradebookId: gradebook.id,
        publishedOnly: family,
        onlyStudentIds: family ? await studentIdsForFamily(request.caller) : undefined,
        // `from` and `to` narrow the grid to the work due in a week, quarter or semester.
        period: periodFrom(request.query.from, request.query.to),
      });
    },
  );

  app.put(
    "/scores",
    {
      schema: {
        tags: ["scores"],
        summary: "Record one mark",
        description:
          "Points, a code, or both. Points above the assignment total are accepted — that is how extra credit is given. `isLate` flags points as handed in late, so the school's late penalty comes off them.",
        security: [{ bearerAuth: [] }],
        body: scoreWriteSchema,
        response: {
          200: scoreSchema.extend({
            /// True when the code asked for needs an administrator: a request was
            /// filed and the mark itself is unchanged.
            excuseRequested: z.boolean(),
          }),
          400: errorSchema,
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request) => {
      const assignment = await prisma.assignment.findUnique({
        where: { id: request.body.assignmentId },
        select: { gradebookId: true },
      });
      if (!assignment) throw notFound("Assignment");
      await requireGradebook(request.caller, assignment.gradebookId, { write: true });

      const {
        scores: [score],
        excuseRequests,
      } = await writeScores([request.body], {
        actorId: request.caller.id,
        schoolId: request.caller.schoolId,
        source: "MANUAL",
        canApprove: isAdmin(request.caller),
        log: request.log,
      });

      const withCode = await prisma.score.findUniqueOrThrow({
        where: { id: score.id },
        include: { code: true },
      });
      return { ...serializeScore(withCode), excuseRequested: excuseRequests > 0 };
    },
  );

  app.post(
    "/scores/bulk",
    {
      schema: {
        tags: ["scores"],
        summary: "Record a run of marks in one transaction",
        description:
          "What the grid posts when a teacher fills a column. All of it lands or none of it does, so a half-saved column cannot be mistaken for a graded one.",
        security: [{ bearerAuth: [] }],
        body: z.object({ scores: z.array(scoreWriteSchema).min(1).max(1000) }),
        response: {
          200: z.object({
            saved: z.number(),
            scores: z.array(scoreSchema),
            /// How many marks became a request for an administrator instead.
            excuseRequests: z.number(),
          }),
          400: errorSchema,
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request) => {
      const assignmentIds = [...new Set(request.body.scores.map((s) => s.assignmentId))];
      const assignments = await prisma.assignment.findMany({
        where: { id: { in: assignmentIds } },
        select: { gradebookId: true },
      });
      if (assignments.length !== assignmentIds.length) throw notFound("Assignment");

      // Every gradebook the batch touches has to be one this teacher may write to.
      for (const gradebookId of new Set(assignments.map((a) => a.gradebookId))) {
        await requireGradebook(request.caller, gradebookId, { write: true });
      }

      const written = await writeScores(request.body.scores, {
        actorId: request.caller.id,
        schoolId: request.caller.schoolId,
        source: "MANUAL",
        canApprove: isAdmin(request.caller),
        log: request.log,
      });

      const scores = await prisma.score.findMany({
        where: { id: { in: written.scores.map((s) => s.id) } },
        include: { code: true },
      });

      return {
        saved: scores.length,
        scores: scores.map(serializeScore),
        excuseRequests: written.excuseRequests,
      };
    },
  );

  app.get(
    "/pending",
    {
      schema: {
        tags: ["scores"],
        summary: "Everything waiting to be marked, oldest first",
        description:
          "The teacher's follow-up queue, across every class they teach: whole assignments handed in and not marked yet, and individual marks left pending. `minDays` matches what the digest email nags about.",
        security: [{ bearerAuth: [] }],
        querystring: z.object({
          gradebookId: z.string().uuid().optional(),
          minDays: z.coerce.number().int().min(0).default(0),
        }),
        response: {
          200: z.object({
            items: z.array(pendingItemSchema),
            assignments: z.array(pendingAssignmentSchema),
            /// Both lists together: what the badge on the launcher counts.
            total: z.number(),
          }),
          403: errorSchema,
        },
      },
    },
    async (request) => {
      const { caller } = request;
      requireStaff(caller);
      const [items, assignments] = await Promise.all([
        findPendingFor(caller.id, caller.role, caller.schoolId, request.query),
        findPendingAssignmentsFor(caller.id, caller.role, caller.schoolId, request.query),
      ]);
      return { items, assignments, total: items.length + assignments.length };
    },
  );

  app.get(
    "/scores/:id/history",
    {
      schema: {
        tags: ["scores"],
        summary: "Every change ever made to one mark",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: {
          200: z.object({
            events: z.array(
              z.object({
                id: z.string(),
                source: z.enum(["MANUAL", "IMPORT", "COPY", "API"]),
                actorName: z.string().nullable(),
                fromPoints: z.number().nullable(),
                toPoints: z.number().nullable(),
                fromCode: z.string().nullable(),
                toCode: z.string().nullable(),
                createdAt: z.string(),
              }),
            ),
          }),
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request) => {
      // Who changed a mark, and when, is a staffroom question: a family sees the
      // mark itself, not the trail behind every mark in the class.
      requireStaff(request.caller);
      const score = await prisma.score.findUnique({
        where: { id: request.params.id },
        include: { assignment: { select: { gradebookId: true } } },
      });
      if (!score) throw notFound("Score");
      await requireGradebook(request.caller, score.assignment.gradebookId);

      const events = await prisma.scoreEvent.findMany({
        where: { scoreId: score.id },
        include: { actor: { select: { firstName: true, lastName: true } } },
        orderBy: { createdAt: "desc" },
      });

      return {
        events: events.map((e) => ({
          id: e.id,
          source: e.source,
          actorName: e.actor ? `${e.actor.firstName} ${e.actor.lastName}` : null,
          fromPoints: e.fromPoints === null ? null : Number(e.fromPoints),
          toPoints: e.toPoints === null ? null : Number(e.toPoints),
          fromCode: e.fromCode,
          toCode: e.toCode,
          createdAt: e.createdAt.toISOString(),
        })),
      };
    },
  );
};

/// The other half of the queue: whole assignments the teacher has said are in
/// and waiting to be marked. A pending mark is about one student; this is about
/// the pile on the desk.
export async function findPendingAssignmentsFor(
  userId: string,
  role: string,
  schoolId: string,
  opts: { gradebookId?: string; minDays?: number } = {},
) {
  const sectionIds = role === "ADMIN" ? undefined : await sectionIdsForTeacher(userId);
  const cutoff =
    opts.minDays && opts.minDays > 0
      ? new Date(Date.now() - opts.minDays * 86_400_000)
      : undefined;

  const assignments = await prisma.assignment.findMany({
    where: {
      pendingSince: cutoff ? { lte: cutoff } : { not: null },
      gradebookId: opts.gradebookId,
      status: { not: "ARCHIVED" },
      gradebook: {
        schoolId,
        sectionId: sectionIds ? { in: sectionIds } : { not: null },
      },
    },
    include: {
      gradebook: { include: { section: { include: { _count: { select: { enrollments: true } } } } } },
      _count: { select: { scores: true } },
    },
    orderBy: [{ pendingSince: "asc" }],
  });

  const now = Date.now();
  return assignments.map((assignment) => ({
    assignmentId: assignment.id,
    gradebookId: assignment.gradebookId,
    gradebookName: assignment.gradebook.name,
    className: assignment.gradebook.section?.name ?? null,
    assignmentName: assignment.name,
    dueOn: assignment.dueOn?.toISOString() ?? null,
    pendingSince: assignment.pendingSince?.toISOString() ?? null,
    daysPending: assignment.pendingSince
      ? Math.floor((now - assignment.pendingSince.getTime()) / 86_400_000)
      : 0,
    marked: assignment._count.scores,
    roster: assignment.gradebook.section?._count.enrollments ?? 0,
  }));
}

/// Shared by the queue endpoint and the nightly digest, so what a teacher reads in
/// the app and what lands in their inbox are the same list.
export async function findPendingFor(
  userId: string,
  role: string,
  schoolId: string,
  opts: { gradebookId?: string; minDays?: number } = {},
) {
  const sectionIds = role === "ADMIN" ? undefined : await sectionIdsForTeacher(userId);
  const cutoff =
    opts.minDays && opts.minDays > 0
      ? new Date(Date.now() - opts.minDays * 86_400_000)
      : undefined;

  const scores = await prisma.score.findMany({
    where: {
      isPending: true,
      pendingSince: cutoff ? { lte: cutoff } : undefined,
      assignment: {
        gradebookId: opts.gradebookId,
        gradebook: {
          schoolId,
          sectionId: sectionIds ? { in: sectionIds } : undefined,
        },
      },
    },
    include: {
      code: true,
      student: true,
      assignment: { include: { gradebook: { include: { section: true } } } },
    },
    orderBy: [{ pendingSince: "asc" }],
  });

  const now = Date.now();
  return scores.map((score) => ({
    scoreId: score.id,
    gradebookId: score.assignment.gradebookId,
    gradebookName: score.assignment.gradebook.name,
    className: score.assignment.gradebook.section?.name ?? null,
    assignmentId: score.assignmentId,
    assignmentName: score.assignment.name,
    dueOn: score.assignment.dueOn?.toISOString() ?? null,
    studentId: score.studentId,
    studentName: `${score.student.lastName}, ${score.student.preferredName ?? score.student.firstName}`,
    code: score.code?.code ?? null,
    pendingSince: score.pendingSince?.toISOString() ?? null,
    daysPending: score.pendingSince
      ? Math.floor((now - score.pendingSince.getTime()) / 86_400_000)
      : 0,
  }));
}
