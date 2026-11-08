import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { prisma } from "../lib/prisma.js";
import { errorSchema, idParam } from "../lib/http.js";
import { serializeTerm } from "../lib/serialize.js";
import { requireAdmin } from "../lib/access.js";
import { badRequest, notFound } from "../lib/errors.js";

const termSchema = z.object({
  id: z.string(),
  name: z.string(),
  startDate: z.string(),
  endDate: z.string(),
  isCurrent: z.boolean(),
});

export const termRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  app.get(
    "/terms",
    {
      schema: {
        tags: ["terms"],
        summary: "List grading periods",
        security: [{ bearerAuth: [] }],
        response: { 200: z.object({ terms: z.array(termSchema) }) },
      },
    },
    async (request) => {
      const terms = await prisma.term.findMany({
        where: { schoolId: request.caller.schoolId },
        orderBy: { startDate: "desc" },
      });
      return { terms: terms.map(serializeTerm) };
    },
  );

  app.post(
    "/terms",
    {
      schema: {
        tags: ["terms"],
        summary: "Create a grading period",
        security: [{ bearerAuth: [] }],
        body: z.object({
          name: z.string().min(1),
          startDate: z.coerce.date(),
          endDate: z.coerce.date(),
          isCurrent: z.boolean().default(false),
        }),
        response: { 201: termSchema, 400: errorSchema, 403: errorSchema },
      },
    },
    async (request, reply) => {
      requireAdmin(request.caller);
      const { name, startDate, endDate, isCurrent } = request.body;
      if (endDate <= startDate) throw badRequest("A term has to end after it starts");

      const term = await prisma.$transaction(async (tx) => {
        // Exactly one term is "current": it is what every screen defaults to.
        if (isCurrent) {
          await tx.term.updateMany({
            where: { schoolId: request.caller.schoolId },
            data: { isCurrent: false },
          });
        }
        return tx.term.create({
          data: { schoolId: request.caller.schoolId, name, startDate, endDate, isCurrent },
        });
      });

      return reply.code(201).send(serializeTerm(term));
    },
  );

  app.patch(
    "/terms/:id",
    {
      schema: {
        tags: ["terms"],
        summary: "Update a grading period",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({
          name: z.string().min(1).optional(),
          startDate: z.coerce.date().optional(),
          endDate: z.coerce.date().optional(),
          isCurrent: z.boolean().optional(),
        }),
        response: { 200: termSchema, 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      const term = await prisma.term.findFirst({
        where: { id: request.params.id, schoolId: request.caller.schoolId },
      });
      if (!term) throw notFound("Term");

      // The same rule the term was created under, against whichever of the two
      // dates this request is not changing.
      const startDate = request.body.startDate ?? term.startDate;
      const endDate = request.body.endDate ?? term.endDate;
      if (endDate <= startDate) throw badRequest("A term has to end after it starts");

      const updated = await prisma.$transaction(async (tx) => {
        if (request.body.isCurrent) {
          await tx.term.updateMany({
            where: { schoolId: request.caller.schoolId },
            data: { isCurrent: false },
          });
        }
        return tx.term.update({ where: { id: term.id }, data: request.body });
      });

      return serializeTerm(updated);
    },
  );
};
