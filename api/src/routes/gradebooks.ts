import { z } from "zod";
import type { Prisma } from "@prisma/client";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { prisma } from "../lib/prisma.js";
import { errorSchema, idParam } from "../lib/http.js";
import { serializeCategory, serializeGradebook } from "../lib/serialize.js";
import { requireAdmin, requireGradebook, requireSection, sectionIdsForTeacher, studentIdsForFamily } from "../lib/access.js";
import { copyGradebookContents } from "../lib/copy.js";
import { fillAssignmentCodesQuietly } from "../lib/assignmentCodeDb.js";
import { PLAN_CATEGORIES, roleForCategory, syncPlanGradebooks } from "../lib/planGradebook.js";
import { weightWarning } from "../lib/grades.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";

const gradebookSchema = z.object({
  id: z.string(),
  schoolId: z.string(),
  sectionId: z.string().nullable(),
  sectionName: z.string().nullable(),
  termId: z.string().nullable(),
  termName: z.string().nullable(),
  name: z.string(),
  gradingMode: z.enum(["WEIGHTED_CATEGORIES", "TOTAL_POINTS"]),
  scaleId: z.string().nullable(),
  isTemplate: z.boolean(),
  isShared: z.boolean(),
  ownerId: z.string().nullable(),
  publishGrades: z.boolean(),
  followsPlan: z.boolean(),
  copiedFromId: z.string().nullable(),
  assignmentCount: z.number().nullable(),
  categoryCount: z.number().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const planRoleSchema = z.enum(["HOMEWORK", "TEST", "FINAL"]).nullable();

const syncSchema = z.object({
  created: z.number(),
  updated: z.number(),
  removed: z.number(),
  kept: z.number(),
});

const categorySchema = z.object({
  id: z.string(),
  gradebookId: z.string(),
  name: z.string(),
  weight: z.number(),
  dropLowest: z.number(),
  color: z.string(),
  planRole: planRoleSchema,
  position: z.number(),
  assignmentCount: z.number().nullable(),
});

const copyResultSchema = z.object({
  categoriesCreated: z.number(),
  categoriesMatched: z.number(),
  assignmentsCreated: z.number(),
  assignmentsSkipped: z.number(),
});

const gradebookInclude = {
  section: true,
  term: true,
  _count: { select: { assignments: true, categories: true } },
} as const;

/// Gives a gradebook that follows the lesson plan the categories the plan feeds: the usual
/// Homework / Tests & Quizzes / Class Participation / Semester Final when it starts empty,
/// or, for one copied from a template, the roles worked out from the category names.
async function setUpPlanCategories(tx: Prisma.TransactionClient, gradebookId: string, useDefaults: boolean) {
  const existing = await tx.category.findMany({ where: { gradebookId }, orderBy: { position: "asc" } });
  if (existing.length === 0 && useDefaults) {
    await tx.category.createMany({
      data: PLAN_CATEGORIES.map((c, position) => ({ gradebookId, ...c, position })),
    });
    return;
  }
  const taken = new Set(existing.map((c) => c.planRole).filter(Boolean));
  for (const category of existing) {
    if (category.planRole) continue;
    const role = roleForCategory(category.name);
    if (!role || taken.has(role)) continue;
    taken.add(role);
    await tx.category.update({ where: { id: category.id }, data: { planRole: role } });
  }
}

export const gradebookRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  app.get(
    "/gradebooks",
    {
      schema: {
        tags: ["gradebooks"],
        summary: "List gradebooks, or the templates available to copy from",
        security: [{ bearerAuth: [] }],
        querystring: z.object({
          termId: z.string().uuid().optional(),
          classId: z.string().uuid().optional(),
          /// `only` lists templates, which is what the "preload from" picker shows.
          templates: z.enum(["exclude", "include", "only"]).default("exclude"),
        }),
        response: { 200: z.object({ gradebooks: z.array(gradebookSchema) }) },
      },
    },
    async (request) => {
      const { caller } = request;
      const { templates, termId, classId } = request.query;

      const scope =
        caller.role === "ADMIN"
          ? {}
          : caller.role === "TEACHER"
            ? {
                OR: [
                  { sectionId: { in: await sectionIdsForTeacher(caller.id) } },
                  // Shared templates belong to the whole staff room; an unshared
                  // one is only ever its author's.
                  { isTemplate: true, isShared: true },
                  { isTemplate: true, ownerId: caller.id },
                ],
              }
            : {
                publishGrades: true,
                section: {
                  enrollments: {
                    some: { studentId: { in: await studentIdsForFamily(caller) }, droppedOn: null },
                  },
                },
              };

      const gradebooks = await prisma.gradebook.findMany({
        where: {
          schoolId: caller.schoolId,
          termId,
          sectionId: classId,
          isTemplate: templates === "only" ? true : templates === "exclude" ? false : undefined,
          ...scope,
        },
        include: gradebookInclude,
        orderBy: [{ updatedAt: "desc" }],
      });

      return { gradebooks: gradebooks.map(serializeGradebook) };
    },
  );

  app.post(
    "/gradebooks",
    {
      schema: {
        tags: ["gradebooks"],
        summary: "Create a gradebook, optionally preloaded from a template or another gradebook",
        description:
          "`copyFromId` fills the new gradebook with that one's categories, their weights and (unless you say otherwise) its assignments. No marks are ever copied.",
        security: [{ bearerAuth: [] }],
        body: z.object({
          name: z.string().min(1),
          classId: z.string().uuid().optional(),
          termId: z.string().uuid().optional(),
          gradingMode: z.enum(["WEIGHTED_CATEGORIES", "TOTAL_POINTS"]).default("WEIGHTED_CATEGORIES"),
          scaleId: z.string().uuid().optional(),
          isTemplate: z.boolean().default(false),
          isShared: z.boolean().default(false),
          copyFromId: z.string().uuid().optional(),
          copyAssignments: z.boolean().default(true),
          shiftDueDatesByDays: z.number().int().optional(),
          /// Fill it from the class's lesson plan: homework and tests become assignments on the
          /// plan's days. Without a template to copy, it starts with Homework, Tests & Quizzes,
          /// Class Participation and Semester Final at 20/60/10/10.
          followsPlan: z.boolean().default(false),
        }),
        response: {
          201: z.object({ gradebook: gradebookSchema, copied: copyResultSchema.nullable(), synced: syncSchema.nullable() }),
          400: errorSchema,
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request, reply) => {
      const { caller } = request;
      const { classId, termId, copyFromId, copyAssignments, shiftDueDatesByDays, ...rest } =
        request.body;

      if (rest.isTemplate && classId) {
        throw badRequest("A template belongs to no class — leave the class out");
      }
      if (!rest.isTemplate && !classId) throw badRequest("A gradebook needs a class");
      if (rest.isShared && !rest.isTemplate) throw badRequest("Only a template can be shared");
      if (rest.followsPlan && (rest.isTemplate || !classId)) {
        throw badRequest("Only a class's gradebook can follow its lesson plan");
      }
      if (classId) await requireSection(caller, classId, { write: true });
      if (rest.isTemplate && rest.isShared) requireAdmin(caller);
      // A class runs for the whole year and has one gradebook; weeks, quarters and semesters are
      // views of it, not gradebooks of their own.
      if (classId && !rest.isTemplate && (await prisma.gradebook.count({ where: { sectionId: classId, isTemplate: false } })) > 0) {
        throw badRequest("This class already has its gradebook for the year. Choose a week, quarter or semester to look at part of it.");
      }

      if (termId) {
        const term = await prisma.term.findFirst({ where: { id: termId, schoolId: caller.schoolId } });
        if (!term) throw notFound("Term");
      }

      // A gradebook a teacher can read is a gradebook they can copy from, which is
      // exactly what requireGradebook decides.
      if (copyFromId) await requireGradebook(caller, copyFromId);

      const { gradebook, copied } = await prisma.$transaction(async (tx) => {
        const scaleId =
          rest.scaleId ??
          (await tx.gradingScale.findFirst({
            where: { schoolId: caller.schoolId, isDefault: true },
            select: { id: true },
          }))?.id;

        const created = await tx.gradebook.create({
          data: {
            schoolId: caller.schoolId,
            sectionId: classId ?? null,
            termId: termId ?? null,
            ...rest,
            ownerId: caller.id,
            scaleId: scaleId ?? null,
            copiedFromId: copyFromId ?? null,
          },
          include: gradebookInclude,
        });

        const copyResult = copyFromId
          ? await copyGradebookContents(tx, {
              sourceId: copyFromId,
              targetId: created.id,
              includeAssignments: copyAssignments,
              mode: "MERGE",
              shiftDueDatesByDays,
            })
          : null;

        if (rest.followsPlan) await setUpPlanCategories(tx, created.id, !copyFromId);

        return { gradebook: created, copied: copyResult };
      });

      const synced = rest.followsPlan && classId ? await syncPlanGradebooks(classId) : null;
      await fillAssignmentCodesQuietly(classId, request.log);
      return reply
        .code(201)
        .send({ gradebook: serializeGradebook(gradebook), copied, synced });
    },
  );

  app.get(
    "/gradebooks/:id",
    {
      schema: {
        tags: ["gradebooks"],
        summary: "A gradebook with its categories",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: {
          200: z.object({
            gradebook: gradebookSchema,
            categories: z.array(categorySchema),
            /// Shown to the teacher when the weights do not add to 100%.
            weightWarning: z.string().nullable(),
          }),
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request) => {
      await requireGradebook(request.caller, request.params.id);
      const gradebook = await prisma.gradebook.findUniqueOrThrow({
        where: { id: request.params.id },
        include: gradebookInclude,
      });
      const categories = await prisma.category.findMany({
        where: { gradebookId: gradebook.id },
        include: { _count: { select: { assignments: true } } },
        orderBy: { position: "asc" },
      });

      return {
        gradebook: serializeGradebook(gradebook),
        categories: categories.map(serializeCategory),
        weightWarning:
          gradebook.gradingMode === "WEIGHTED_CATEGORIES"
            ? weightWarning(
                categories.map((c) => ({
                  id: c.id,
                  name: c.name,
                  weight: Number(c.weight),
                  dropLowest: c.dropLowest,
                })),
              )
            : null,
      };
    },
  );

  app.patch(
    "/gradebooks/:id",
    {
      schema: {
        tags: ["gradebooks"],
        summary: "Update a gradebook",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({
          name: z.string().min(1).optional(),
          gradingMode: z.enum(["WEIGHTED_CATEGORIES", "TOTAL_POINTS"]).optional(),
          scaleId: z.string().uuid().nullable().optional(),
          termId: z.string().uuid().nullable().optional(),
          /// Turning this on is what lets families see the class at all.
          publishGrades: z.boolean().optional(),
          isShared: z.boolean().optional(),
          /// Turning this on fills the gradebook from the class's lesson plan straight away.
          followsPlan: z.boolean().optional(),
        }),
        response: { 200: gradebookSchema, 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const gradebook = await requireGradebook(request.caller, request.params.id, { write: true });
      if (request.body.isShared !== undefined) requireAdmin(request.caller);
      if (request.body.followsPlan && (gradebook.isTemplate || !gradebook.sectionId)) {
        throw badRequest("Only a class's gradebook can follow its lesson plan");
      }

      const updated = await prisma.gradebook.update({
        where: { id: gradebook.id },
        data: request.body,
        include: gradebookInclude,
      });
      if (request.body.followsPlan && gradebook.sectionId) {
        // An empty gradebook gets the usual categories; one with categories gets roles by name.
        await prisma.$transaction((tx) => setUpPlanCategories(tx, gradebook.id, true));
        await syncPlanGradebooks(gradebook.sectionId);
      }
      return serializeGradebook(updated);
    },
  );

  app.delete(
    "/gradebooks/:id",
    {
      schema: {
        tags: ["gradebooks"],
        summary: "Delete a gradebook",
        description: "Refused once it holds marks — grades are not something to lose by accident.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: { 204: z.null(), 409: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      const gradebook = await requireGradebook(request.caller, request.params.id, { write: true });
      const marks = await prisma.score.count({ where: { assignment: { gradebookId: gradebook.id } } });
      if (marks > 0) {
        throw conflict(`This gradebook holds ${marks} marks. Clear them first if you really mean to delete it.`);
      }
      await prisma.gradebook.delete({ where: { id: gradebook.id } });
      return reply.code(204).send(null);
    },
  );

  app.post(
    "/gradebooks/:id/copy-from",
    {
      schema: {
        tags: ["gradebooks"],
        summary: "Copy categories and assignments in from another gradebook or template",
        description:
          "MERGE adds what is missing and leaves the rest alone, matching categories by name. REPLACE clears the target first and is refused once it holds marks.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({
          sourceGradebookId: z.string().uuid(),
          includeAssignments: z.boolean().default(true),
          includeDrafts: z.boolean().default(false),
          mode: z.enum(["MERGE", "REPLACE"]).default("MERGE"),
          shiftDueDatesByDays: z.number().int().optional(),
        }),
        response: { 200: copyResultSchema, 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const target = await requireGradebook(request.caller, request.params.id, { write: true });
      await requireGradebook(request.caller, request.body.sourceGradebookId);

      const copied = await prisma.$transaction((tx) =>
        copyGradebookContents(tx, {
          sourceId: request.body.sourceGradebookId,
          targetId: target.id,
          includeAssignments: request.body.includeAssignments,
          includeDrafts: request.body.includeDrafts,
          mode: request.body.mode,
          shiftDueDatesByDays: request.body.shiftDueDatesByDays,
        }),
      );
      await fillAssignmentCodesQuietly(target.sectionId, request.log);
      return copied;
    },
  );

  app.post(
    "/gradebooks/:id/save-as-template",
    {
      schema: {
        tags: ["gradebooks"],
        summary: "Save this gradebook's shape as a reusable template",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({
          name: z.string().min(1),
          includeAssignments: z.boolean().default(true),
          /// A shared template is offered to every teacher; admins only.
          isShared: z.boolean().default(false),
        }),
        response: { 201: gradebookSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      const source = await requireGradebook(request.caller, request.params.id);
      if (request.body.isShared) requireAdmin(request.caller);

      const template = await prisma.$transaction(async (tx) => {
        const created = await tx.gradebook.create({
          data: {
            schoolId: request.caller.schoolId,
            name: request.body.name,
            gradingMode: source.gradingMode,
            scaleId: source.scaleId,
            isTemplate: true,
            isShared: request.body.isShared,
            ownerId: request.caller.id,
            copiedFromId: source.id,
          },
          include: gradebookInclude,
        });
        await copyGradebookContents(tx, {
          sourceId: source.id,
          targetId: created.id,
          includeAssignments: request.body.includeAssignments,
          mode: "MERGE",
        });
        return created;
      });

      return reply.code(201).send(serializeGradebook(template));
    },
  );

  app.post(
    "/gradebooks/:id/sync-plan",
    {
      schema: {
        tags: ["gradebooks"],
        summary: "Bring this gradebook into line with the class's lesson plan",
        description:
          "Adds an assignment for each piece of homework and each test the plan names that this gradebook's term covers, and updates the name and dates of those already made. Points, weights, categories and marks are never touched. Work that has left the plan is removed if unmarked and kept, as an ordinary assignment, if marked. This also runs by itself whenever the plan is saved.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: { 200: syncSchema, 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const gradebook = await requireGradebook(request.caller, request.params.id, { write: true });
      if (!gradebook.sectionId || gradebook.isTemplate) throw badRequest("Only a class's gradebook has a lesson plan");
      if (!gradebook.followsPlan) throw badRequest("This gradebook does not follow the lesson plan");
      return syncPlanGradebooks(gradebook.sectionId);
    },
  );

  // --- Categories -----------------------------------------------------------

  app.post(
    "/gradebooks/:id/categories",
    {
      schema: {
        tags: ["gradebooks"],
        summary: "Add a category with its weight",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({
          name: z.string().min(1),
          weight: z.number().min(0).max(1000),
          dropLowest: z.number().int().min(0).default(0),
          color: z.string().default("#64748b"),
          planRole: planRoleSchema.optional(),
        }),
        response: { 201: categorySchema, 403: errorSchema, 404: errorSchema, 409: errorSchema },
      },
    },
    async (request, reply) => {
      const gradebook = await requireGradebook(request.caller, request.params.id, { write: true });

      const existing = await prisma.category.count({ where: { gradebookId: gradebook.id } });
      const category = await prisma.category
        .create({
          data: { gradebookId: gradebook.id, ...request.body, position: existing },
          include: { _count: { select: { assignments: true } } },
        })
        .catch(() => {
          throw conflict("That gradebook already has a category with that name");
        });

      return reply.code(201).send(serializeCategory(category));
    },
  );

  app.patch(
    "/categories/:id",
    {
      schema: {
        tags: ["gradebooks"],
        summary: "Update a category",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({
          name: z.string().min(1).optional(),
          weight: z.number().min(0).max(1000).optional(),
          dropLowest: z.number().int().min(0).optional(),
          color: z.string().optional(),
          position: z.number().int().min(0).optional(),
          /// Which lesson-plan lines feed this category (null: none; filled by hand).
          planRole: planRoleSchema.optional(),
        }),
        response: { 200: categorySchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const category = await prisma.category.findUnique({ where: { id: request.params.id } });
      if (!category) throw notFound("Category");
      await requireGradebook(request.caller, category.gradebookId, { write: true });

      const updated = await prisma.category.update({
        where: { id: category.id },
        data: request.body,
        include: { _count: { select: { assignments: true } } },
      });
      return serializeCategory(updated);
    },
  );

  app.delete(
    "/categories/:id",
    {
      schema: {
        tags: ["gradebooks"],
        summary: "Delete a category",
        description:
          "Assignments in it are kept and become uncategorised, so nothing silently loses its marks.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: { 204: z.null(), 403: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      const category = await prisma.category.findUnique({ where: { id: request.params.id } });
      if (!category) throw notFound("Category");
      await requireGradebook(request.caller, category.gradebookId, { write: true });

      await prisma.category.delete({ where: { id: category.id } });
      return reply.code(204).send(null);
    },
  );
};
