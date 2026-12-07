import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { prisma } from "../lib/prisma.js";
import { errorSchema, idParam } from "../lib/http.js";
import { codeSchema } from "../lib/schemas.js";
import { serializeCode } from "../lib/serialize.js";
import { requireAdmin } from "../lib/access.js";
import { conflict, notFound } from "../lib/errors.js";

const scaleSchema = z.object({
  id: z.string(),
  name: z.string(),
  isDefault: z.boolean(),
  bands: z.array(
    z.object({
      id: z.string(),
      letter: z.string(),
      minPercent: z.number(),
      gpaPoints: z.number().nullable(),
    }),
  ),
});

/// Grade codes are the school's own vocabulary — absent, missing, pending, or
/// anything else it wants to record — so they are data an administrator edits,
/// not a list baked into the code.
export const codeRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  app.get(
    "/codes",
    {
      schema: {
        tags: ["codes"],
        summary: "The grade codes this school uses",
        security: [{ bearerAuth: [] }],
        querystring: z.object({ includeInactive: z.coerce.boolean().default(false) }),
        response: {
          200: z.object({
            codes: z.array(codeSchema),
            /// What a mark flagged late loses, in percent.
            latePenaltyPercent: z.number(),
          }),
        },
      },
    },
    async (request) => {
      const [codes, school] = await Promise.all([
        prisma.gradeCode.findMany({
          where: {
            schoolId: request.caller.schoolId,
            isActive: request.query.includeInactive ? undefined : true,
          },
          orderBy: [{ position: "asc" }, { code: "asc" }],
        }),
        prisma.school.findUniqueOrThrow({
          where: { id: request.caller.schoolId },
          select: { latePenaltyPercent: true },
        }),
      ]);
      return { codes: codes.map(serializeCode), latePenaltyPercent: Number(school.latePenaltyPercent) };
    },
  );

  app.put(
    "/codes/late-penalty",
    {
      schema: {
        tags: ["codes"],
        summary: "Set the school's late penalty",
        description:
          "The percentage a mark flagged late loses. Marks already flagged late follow the new value, as every average is worked out afresh.",
        security: [{ bearerAuth: [] }],
        body: z.object({ latePenaltyPercent: z.number().min(0).max(100) }),
        response: { 200: z.object({ latePenaltyPercent: z.number() }), 403: errorSchema },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      const school = await prisma.school.update({
        where: { id: request.caller.schoolId },
        data: { latePenaltyPercent: request.body.latePenaltyPercent },
        select: { latePenaltyPercent: true },
      });
      return { latePenaltyPercent: Number(school.latePenaltyPercent) };
    },
  );

  app.post(
    "/codes",
    {
      schema: {
        tags: ["codes"],
        summary: "Add a grade code",
        description:
          "`treatment` decides what the mark does to an average: ZERO counts it as nothing earned, EXCLUDED leaves it out, PENDING leaves it out *and* puts it in the follow-up queue.",
        security: [{ bearerAuth: [] }],
        body: z.object({
          code: z.string().min(1).max(4),
          label: z.string().min(1),
          treatment: z.enum(["ZERO", "EXCLUDED", "PENDING"]),
          color: z.string().default("#64748b"),
          penaltyPercent: z.number().min(0).max(100).nullable().optional(),
          requiresApproval: z.boolean().default(false),
        }),
        response: { 201: codeSchema, 403: errorSchema, 409: errorSchema },
      },
    },
    async (request, reply) => {
      requireAdmin(request.caller);

      const taken = await prisma.gradeCode.findFirst({
        where: { schoolId: request.caller.schoolId, code: request.body.code },
      });
      if (taken) throw conflict(`The code "${request.body.code}" is already in use`);

      const position = await prisma.gradeCode.count({ where: { schoolId: request.caller.schoolId } });
      const created = await prisma.gradeCode.create({
        data: { schoolId: request.caller.schoolId, ...request.body, position },
      });
      return reply.code(201).send(serializeCode(created));
    },
  );

  app.patch(
    "/codes/:id",
    {
      schema: {
        tags: ["codes"],
        summary: "Update a grade code",
        description:
          "A built-in code can be relabelled, recoloured, and have its treatment changed — a school that would rather chase absences than forgive them can set Absent to PENDING — but its short code stays put, because every mark ever recorded refers to it.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({
          code: z.string().min(1).max(4).optional(),
          label: z.string().min(1).optional(),
          treatment: z.enum(["ZERO", "EXCLUDED", "PENDING"]).optional(),
          color: z.string().optional(),
          penaltyPercent: z.number().min(0).max(100).nullable().optional(),
          requiresApproval: z.boolean().optional(),
          isActive: z.boolean().optional(),
          position: z.number().int().min(0).optional(),
        }),
        response: { 200: codeSchema, 403: errorSchema, 404: errorSchema, 409: errorSchema },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      const code = await prisma.gradeCode.findFirst({
        where: { id: request.params.id, schoolId: request.caller.schoolId },
      });
      if (!code) throw notFound("Grade code");
      if (code.isSystem && request.body.code && request.body.code !== code.code) {
        throw conflict("A built-in code keeps its letter; rename its label instead");
      }

      const updated = await prisma.gradeCode.update({ where: { id: code.id }, data: request.body });

      // Changing a treatment to or from PENDING has to reach the marks already
      // carrying it, or the follow-up queue quietly disagrees with the settings.
      if (request.body.treatment && request.body.treatment !== code.treatment) {
        const becamePending = request.body.treatment === "PENDING";
        await prisma.score.updateMany({
          where: { codeId: code.id, points: null },
          data: becamePending
            ? { isPending: true, pendingSince: new Date(), resolvedAt: null }
            : { isPending: false, pendingSince: null },
        });
      }

      return serializeCode(updated);
    },
  );

  app.delete(
    "/codes/:id",
    {
      schema: {
        tags: ["codes"],
        summary: "Retire a grade code",
        description:
          "A code that has never been used is deleted outright. One that marks exist against is deactivated instead: it disappears from the picker while the marks it explains stay readable.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: {
          200: z.object({ deleted: z.boolean(), deactivated: z.boolean() }),
          403: errorSchema,
          404: errorSchema,
          409: errorSchema,
        },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      const code = await prisma.gradeCode.findFirst({
        where: { id: request.params.id, schoolId: request.caller.schoolId },
      });
      if (!code) throw notFound("Grade code");
      if (code.isSystem) throw conflict("A built-in code can be deactivated but not deleted");

      const used = await prisma.score.count({ where: { codeId: code.id } });
      if (used > 0) {
        await prisma.gradeCode.update({ where: { id: code.id }, data: { isActive: false } });
        return { deleted: false, deactivated: true };
      }

      await prisma.gradeCode.delete({ where: { id: code.id } });
      return { deleted: true, deactivated: false };
    },
  );

  // --- Grading scales -------------------------------------------------------

  app.get(
    "/grading-scales",
    {
      schema: {
        tags: ["codes"],
        summary: "Percent-to-letter scales",
        security: [{ bearerAuth: [] }],
        response: { 200: z.object({ scales: z.array(scaleSchema) }) },
      },
    },
    async (request) => {
      const scales = await prisma.gradingScale.findMany({
        where: { schoolId: request.caller.schoolId },
        include: { bands: { orderBy: { minPercent: "desc" } } },
        orderBy: { name: "asc" },
      });

      return {
        scales: scales.map((s) => ({
          id: s.id,
          name: s.name,
          isDefault: s.isDefault,
          bands: s.bands.map((b) => ({
            id: b.id,
            letter: b.letter,
            minPercent: Number(b.minPercent),
            gpaPoints: b.gpaPoints === null ? null : Number(b.gpaPoints),
          })),
        })),
      };
    },
  );

  app.put(
    "/grading-scales/:id/bands",
    {
      schema: {
        tags: ["codes"],
        summary: "Replace the bands on a scale",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({
          bands: z
            .array(
              z.object({
                letter: z.string().min(1).max(4),
                minPercent: z.number().min(0).max(100),
                gpaPoints: z.number().min(0).max(5).nullable().optional(),
              }),
            )
            .min(1),
        }),
        response: { 200: scaleSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      const scale = await prisma.gradingScale.findFirst({
        where: { id: request.params.id, schoolId: request.caller.schoolId },
      });
      if (!scale) throw notFound("Grading scale");

      const updated = await prisma.$transaction(async (tx) => {
        await tx.gradeBand.deleteMany({ where: { scaleId: scale.id } });
        await tx.gradeBand.createMany({
          data: request.body.bands.map((b) => ({
            scaleId: scale.id,
            letter: b.letter,
            minPercent: b.minPercent.toString(),
            gpaPoints: b.gpaPoints == null ? null : b.gpaPoints.toString(),
          })),
        });
        return tx.gradingScale.findUniqueOrThrow({
          where: { id: scale.id },
          include: { bands: { orderBy: { minPercent: "desc" } } },
        });
      });

      return {
        id: updated.id,
        name: updated.name,
        isDefault: updated.isDefault,
        bands: updated.bands.map((b) => ({
          id: b.id,
          letter: b.letter,
          minPercent: Number(b.minPercent),
          gpaPoints: b.gpaPoints === null ? null : Number(b.gpaPoints),
        })),
      };
    },
  );
};
