import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { prisma } from "../lib/prisma.js";
import { fillAssignmentCodesQuietly } from "../lib/assignmentCodeDb.js";
import { FAMILY_VISIBLE_ASSIGNMENT } from "../lib/visibility.js";
import { errorSchema, idParam } from "../lib/http.js";
import { serializeAssignment } from "../lib/serialize.js";
import { isAdmin, requireGradebook } from "../lib/access.js";
import { writeScores } from "../lib/scores.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";

const assignmentSchema = z.object({
  id: z.string(),
  gradebookId: z.string(),
  categoryId: z.string().nullable(),
  name: z.string(),
  description: z.string().nullable(),
  pointsPossible: z.number(),
  weight: z.number(),
  assignedOn: z.string().nullable(),
  dueOn: z.string().nullable(),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]),
  isExtraCredit: z.boolean(),
  /// Handed in and waiting to be marked.
  isPending: z.boolean(),
  pendingSince: z.string().nullable(),
  position: z.number(),
  copiedFromId: z.string().nullable(),
  fromPlan: z.boolean(),
  planWorkId: z.string().nullable(),
  /// The assignment's ID, such as 2627_Alg2_5.1_Exercises.
  code: z.string().nullable(),
  scoreCount: z.number().nullable(),
  homeworkCount: z.number().nullable(),
});

const assignmentInput = z.object({
  name: z.string().min(1),
  categoryId: z.string().uuid().nullable().optional(),
  description: z.string().optional(),
  /// Zero is legal: an ungraded practice piece still belongs on the list.
  pointsPossible: z.number().min(0).max(100_000),
  /// Relative weight inside the category, not a percentage of the grade.
  weight: z.number().min(0).max(1000).default(1),
  /// null clears the date.
  assignedOn: z.union([z.null(), z.coerce.date()]).optional(),
  dueOn: z.union([z.null(), z.coerce.date()]).optional(),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).default("PUBLISHED"),
  /// Adds points without adding to the points possible, so a student can finish
  /// above 100%.
  isExtraCredit: z.boolean().default(false),
  /// The work is in and waiting to be marked. It stays out of every average
  /// either way — nothing has been recorded yet — but saying so puts it in the
  /// teacher's queue and tells families their work arrived.
  isPending: z.boolean().default(false),
});

export const assignmentRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  app.get(
    "/gradebooks/:id/assignments",
    {
      schema: {
        tags: ["assignments"],
        summary: "Every assignment in a gradebook",
        security: [{ bearerAuth: [] }],
        params: idParam,
        querystring: z.object({ categoryId: z.string().uuid().optional() }),
        response: {
          200: z.object({ assignments: z.array(assignmentSchema) }),
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request) => {
      const gradebook = await requireGradebook(request.caller, request.params.id);
      const isFamily = request.caller.role === "PARENT" || request.caller.role === "STUDENT";

      const assignments = await prisma.assignment.findMany({
        where: {
          gradebookId: gradebook.id,
          categoryId: request.query.categoryId,
          // A draft is the teacher thinking out loud; families never see it.
          ...(isFamily ? FAMILY_VISIBLE_ASSIGNMENT : {}),
        },
        include: { _count: { select: { scores: true } } },
        orderBy: [{ dueOn: "asc" }, { position: "asc" }, { createdAt: "asc" }],
      });

      return { assignments: assignments.map((a) => serializeAssignment(a, { withCode: true })) };
    },
  );

  app.post(
    "/gradebooks/:id/assignments",
    {
      schema: {
        tags: ["assignments"],
        summary: "Add one assignment",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: assignmentInput,
        response: { 201: assignmentSchema, 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      const gradebook = await requireGradebook(request.caller, request.params.id, { write: true });
      await assertCategory(gradebook.id, request.body.categoryId);

      const position = await prisma.assignment.count({ where: { gradebookId: gradebook.id } });
      const { isPending, ...rest } = request.body;
      const assignment = await prisma.assignment.create({
        data: {
          gradebookId: gradebook.id,
          ...rest,
          pendingSince: isPending ? new Date() : null,
          position,
        },
        include: { _count: { select: { scores: true } } },
      });
      await fillAssignmentCodesQuietly(gradebook.sectionId, request.log);
      const fresh = await prisma.assignment.findUniqueOrThrow({
        where: { id: assignment.id },
        include: { _count: { select: { scores: true } } },
      });

      return reply.code(201).send(serializeAssignment(fresh, { withCode: true }));
    },
  );

  app.post(
    "/gradebooks/:id/assignments/bulk",
    {
      schema: {
        tags: ["assignments"],
        summary: "Preload a whole list of assignments at once",
        description:
          "What the start-of-term setup screen posts: the term's work, with its categories and weights, in one go. Categories are matched by name and created if they are missing, so the list can be pasted straight from a plan.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({
          assignments: z
            .array(
              assignmentInput
                .omit({ categoryId: true })
                .extend({ categoryName: z.string().optional() }),
            )
            .min(1)
            .max(500),
        }),
        response: {
          201: z.object({
            assignments: z.array(assignmentSchema),
            categoriesCreated: z.array(z.string()),
          }),
          400: errorSchema,
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request, reply) => {
      const gradebook = await requireGradebook(request.caller, request.params.id, { write: true });

      const result = await prisma.$transaction(async (tx) => {
        const categories = await tx.category.findMany({ where: { gradebookId: gradebook.id } });
        const byName = new Map(categories.map((c) => [c.name.toLowerCase(), c]));
        const created: string[] = [];
        let categoryPosition = categories.length;

        let position = await tx.assignment.count({ where: { gradebookId: gradebook.id } });
        const made = [];

        for (const row of request.body.assignments) {
          const { categoryName, isPending, ...rest } = row;
          let categoryId: string | null = null;

          if (categoryName) {
            const match = byName.get(categoryName.toLowerCase());
            if (match) {
              categoryId = match.id;
            } else {
              // A category invented here starts at zero weight: inventing a weight
              // would quietly change what every existing mark is worth.
              const fresh = await tx.category.create({
                data: {
                  gradebookId: gradebook.id,
                  name: categoryName,
                  weight: 0,
                  position: categoryPosition++,
                },
              });
              byName.set(categoryName.toLowerCase(), fresh);
              created.push(fresh.name);
              categoryId = fresh.id;
            }
          }

          made.push(
            await tx.assignment.create({
              data: {
                gradebookId: gradebook.id,
                categoryId,
                ...rest,
                pendingSince: isPending ? new Date() : null,
                position: position++,
              },
              include: { _count: { select: { scores: true } } },
            }),
          );
        }

        return { made, created };
      });

      await fillAssignmentCodesQuietly(gradebook.sectionId, request.log);
      const made = await prisma.assignment.findMany({
        where: { id: { in: result.made.map((a) => a.id) } },
        include: { _count: { select: { scores: true } } },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      });
      return reply.code(201).send({
        assignments: made.map((a) => serializeAssignment(a, { withCode: true })),
        categoriesCreated: result.created,
      });
    },
  );

  app.patch(
    "/assignments/:id",
    {
      schema: {
        tags: ["assignments"],
        summary: "Update an assignment",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: assignmentInput.partial(),
        response: { 200: assignmentSchema, 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const assignment = await prisma.assignment.findUnique({ where: { id: request.params.id } });
      if (!assignment) throw notFound("Assignment");
      await requireGradebook(request.caller, assignment.gradebookId, { write: true });
      if (request.body.categoryId !== undefined) {
        await assertCategory(assignment.gradebookId, request.body.categoryId);
      }

      const { isPending, ...rest } = request.body;
      const updated = await prisma.assignment.update({
        where: { id: assignment.id },
        data: {
          ...rest,
          // Leave the clock alone while it stays pending, so "waiting 4 days"
          // survives an edit to the name or the due date.
          ...(isPending === undefined
            ? {}
            : {
                pendingSince: isPending
                  ? (assignment.pendingSince ?? new Date())
                  : null,
              }),
        },
        include: { _count: { select: { scores: true } } },
      });
      return serializeAssignment(updated, { withCode: true });
    },
  );

  app.delete(
    "/assignments/:id",
    {
      schema: {
        tags: ["assignments"],
        summary: "Delete an assignment",
        description:
          "Refused once it has been marked, unless `force` is set — deleting it takes every mark on it too. Archiving is usually what is wanted instead. An assignment the lesson plan made cannot be deleted here: it would come back.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        querystring: z.object({ force: z.coerce.boolean().default(false) }),
        response: { 204: z.null(), 403: errorSchema, 404: errorSchema, 409: errorSchema },
      },
    },
    async (request, reply) => {
      const assignment = await prisma.assignment.findUnique({
        where: { id: request.params.id },
        include: { _count: { select: { scores: true } } },
      });
      if (!assignment) throw notFound("Assignment");
      await requireGradebook(request.caller, assignment.gradebookId, { write: true });

      if (assignment.planKey) {
        throw conflict(
          "The lesson plan made this assignment and would make it again. Archive it here, or take the work out of the plan.",
        );
      }

      if (assignment._count.scores > 0 && !request.query.force) {
        throw conflict(
          `${assignment._count.scores} marks are recorded on this assignment. Archive it, or delete it with force=true.`,
        );
      }

      await prisma.assignment.delete({ where: { id: assignment.id } });
      return reply.code(204).send(null);
    },
  );

  app.post(
    "/assignments/:id/mark-remaining",
    {
      schema: {
        tags: ["assignments"],
        summary: "Give every still-unmarked student the same code",
        description:
          'The end-of-collection sweep: everyone who has nothing recorded becomes Missing, or Pending, in one action. Students who already have a mark are left alone.',
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({ codeId: z.string().uuid() }),
        response: {
          200: z.object({ marked: z.number(), excuseRequests: z.number() }),
          400: errorSchema,
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request) => {
      const assignment = await prisma.assignment.findUnique({
        where: { id: request.params.id },
        include: { gradebook: { select: { sectionId: true } } },
      });
      if (!assignment) throw notFound("Assignment");
      await requireGradebook(request.caller, assignment.gradebookId, { write: true });
      if (!assignment.gradebook.sectionId) throw badRequest("A template has no students to mark");

      const code = await prisma.gradeCode.findFirst({
        where: { id: request.body.codeId, schoolId: request.caller.schoolId, isActive: true },
      });
      if (!code) throw badRequest("Unknown grade code");

      const roster = await prisma.enrollment.findMany({
        where: { sectionId: assignment.gradebook.sectionId, droppedOn: null },
        select: { studentId: true },
      });
      const marked = await prisma.score.findMany({
        where: { assignmentId: assignment.id },
        select: { studentId: true, points: true, codeId: true },
      });
      const alreadyMarked = new Set(
        marked.filter((s) => s.points !== null || s.codeId !== null).map((s) => s.studentId),
      );

      const targets = roster.map((r) => r.studentId).filter((id) => !alreadyMarked.has(id));
      if (targets.length === 0) return { marked: 0, excuseRequests: 0 };

      const written = await writeScores(
        targets.map((studentId) => ({
          assignmentId: assignment.id,
          studentId,
          points: null,
          codeId: code.id,
        })),
        {
          actorId: request.caller.id,
          schoolId: request.caller.schoolId,
          source: "MANUAL",
          canApprove: isAdmin(request.caller),
        log: request.log,
        },
      );

      return { marked: targets.length - written.excuseRequests, excuseRequests: written.excuseRequests };
    },
  );

  /// A category has to belong to the gradebook it is being attached inside.
  async function assertCategory(gradebookId: string, categoryId: string | null | undefined) {
    if (!categoryId) return;
    const category = await prisma.category.findFirst({ where: { id: categoryId, gradebookId } });
    if (!category) throw badRequest("That category is not in this gradebook");
  }
};
