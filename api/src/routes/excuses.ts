import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { errorSchema, idParam } from "../lib/http.js";
import { isAdmin, requireAdmin, requireStaff } from "../lib/access.js";
import { clearPendingWhenMarked, writeScore } from "../lib/scores.js";
import { conflict, forbidden, notFound } from "../lib/errors.js";

const excuseSchema = z.object({
  id: z.string(),
  status: z.enum(["PENDING", "APPROVED", "DENIED", "CANCELLED"]),
  gradebookId: z.string(),
  gradebookName: z.string(),
  className: z.string().nullable(),
  assignmentId: z.string(),
  assignmentName: z.string(),
  studentId: z.string(),
  studentName: z.string(),
  code: z.string(),
  reason: z.string().nullable(),
  requestedById: z.string(),
  requestedByName: z.string(),
  requestedAt: z.string(),
  decidedByName: z.string().nullable(),
  decidedAt: z.string().nullable(),
  decisionNote: z.string().nullable(),
});

const include = {
  code: { select: { code: true } },
  student: { select: { firstName: true, lastName: true } },
  requestedBy: { select: { firstName: true, lastName: true } },
  decidedBy: { select: { firstName: true, lastName: true } },
  assignment: {
    select: {
      name: true,
      gradebookId: true,
      gradebook: { select: { name: true, section: { select: { name: true } } } },
    },
  },
} satisfies Prisma.ExcuseRequestInclude;

type Row = Prisma.ExcuseRequestGetPayload<{ include: typeof include }>;

function loadOne(id: string, schoolId: string) {
  return prisma.excuseRequest.findFirst({
    where: { id, assignment: { gradebook: { schoolId } } },
    include,
  });
}

function serialize(r: Row) {
  return {
    id: r.id,
    status: r.status,
    gradebookId: r.assignment.gradebookId,
    gradebookName: r.assignment.gradebook.name,
    className: r.assignment.gradebook.section?.name ?? null,
    assignmentId: r.assignmentId,
    assignmentName: r.assignment.name,
    studentId: r.studentId,
    studentName: `${r.student.firstName} ${r.student.lastName}`,
    code: r.code.code,
    reason: r.reason,
    requestedById: r.requestedById,
    requestedByName: `${r.requestedBy.firstName} ${r.requestedBy.lastName}`,
    requestedAt: r.createdAt.toISOString(),
    decidedByName: r.decidedBy ? `${r.decidedBy.firstName} ${r.decidedBy.lastName}` : null,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    decisionNote: r.decisionNote,
  };
}

/// "Excused" is the one mark a teacher cannot give alone. Choosing it in the grid
/// files a request (see `writeScore`); these routes are where an administrator
/// decides, and where a teacher watches what became of theirs.
export const excuseRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  app.get(
    "/excuse-requests",
    {
      schema: {
        tags: ["excuses"],
        summary: "Excuse requests: everyone's for an administrator, your own for a teacher",
        security: [{ bearerAuth: [] }],
        querystring: z.object({
          status: z.enum(["PENDING", "APPROVED", "DENIED", "CANCELLED"]).optional(),
        }),
        response: {
          200: z.object({ requests: z.array(excuseSchema), pending: z.number() }),
          403: errorSchema,
        },
      },
    },
    async (request) => {
      const { caller } = request;
      requireStaff(caller);

      const scope = {
        assignment: { gradebook: { schoolId: caller.schoolId } },
        ...(isAdmin(caller) ? {} : { requestedById: caller.id }),
      };

      const [rows, pending] = await Promise.all([
        prisma.excuseRequest.findMany({
          where: { ...scope, status: request.query.status },
          include,
          take: 300,
          orderBy: { createdAt: "asc" },
        }),
        prisma.excuseRequest.count({ where: { ...scope, status: "PENDING" } }),
      ]);

      // Waiting first, oldest first, so nothing sits at the bottom; then the
      // decided ones, most recent first.
      const waiting = rows.filter((r) => r.status === "PENDING");
      const decided = rows
        .filter((r) => r.status !== "PENDING")
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
      return { requests: [...waiting, ...decided].map(serialize), pending };
    },
  );

  const decisionBody = z.object({ note: z.string().max(2000).nullable().optional() });

  app.post(
    "/excuse-requests/:id/approve",
    {
      schema: {
        tags: ["excuses"],
        summary: "Approve an excuse: the student's mark becomes the excused code",
        description:
          "Replaces whatever the cell held with the excused code, leaving it out of the student's average. The change is recorded in the mark's history as the administrator's.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: decisionBody,
        response: { 200: excuseSchema, 403: errorSchema, 404: errorSchema, 409: errorSchema },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      const found = await loadOne(request.params.id, request.caller.schoolId);
      if (!found) throw notFound("Excuse request");
      if (found.status !== "PENDING") {
        throw conflict(`That request was already ${found.status.toLowerCase()}`);
      }

      await prisma.$transaction(async (tx) => {
        // An excuse means no grade, so any stray points are cleared with it.
        await writeScore(
          tx,
          {
            assignmentId: found.assignmentId,
            studentId: found.studentId,
            points: null,
            codeId: found.codeId,
          },
          {
            actorId: request.caller.id,
            schoolId: request.caller.schoolId,
            source: "MANUAL",
            canApprove: true,
          },
        );
        await clearPendingWhenMarked(tx, [found.assignmentId]);

        await tx.excuseRequest.update({
          where: { id: found.id },
          data: {
            status: "APPROVED",
            decidedById: request.caller.id,
            decidedAt: new Date(),
            decisionNote: request.body.note ?? null,
          },
        });
        await notifyRequester(tx, found, "approved", request.body.note ?? null);
      });

      return serialize((await loadOne(found.id, request.caller.schoolId))!);
    },
  );

  app.post(
    "/excuse-requests/:id/deny",
    {
      schema: {
        tags: ["excuses"],
        summary: "Deny an excuse: the mark stays as it was",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: decisionBody,
        response: { 200: excuseSchema, 403: errorSchema, 404: errorSchema, 409: errorSchema },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      const found = await loadOne(request.params.id, request.caller.schoolId);
      if (!found) throw notFound("Excuse request");
      if (found.status !== "PENDING") {
        throw conflict(`That request was already ${found.status.toLowerCase()}`);
      }

      await prisma.$transaction(async (tx) => {
        await tx.excuseRequest.update({
          where: { id: found.id },
          data: {
            status: "DENIED",
            decidedById: request.caller.id,
            decidedAt: new Date(),
            decisionNote: request.body.note ?? null,
          },
        });
        await notifyRequester(tx, found, "denied", request.body.note ?? null);
      });

      return serialize((await loadOne(found.id, request.caller.schoolId))!);
    },
  );

  app.post(
    "/excuse-requests/:id/cancel",
    {
      schema: {
        tags: ["excuses"],
        summary: "Withdraw a request that has not been decided",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: { 200: excuseSchema, 403: errorSchema, 404: errorSchema, 409: errorSchema },
      },
    },
    async (request) => {
      const { caller } = request;
      requireStaff(caller);
      const found = await loadOne(request.params.id, caller.schoolId);
      if (!found) throw notFound("Excuse request");
      if (!isAdmin(caller) && found.requestedById !== caller.id) {
        throw forbidden("Only the person who asked can withdraw a request");
      }
      if (found.status !== "PENDING") {
        throw conflict(`That request was already ${found.status.toLowerCase()}`);
      }

      await prisma.excuseRequest.update({ where: { id: found.id }, data: { status: "CANCELLED" } });
      return serialize((await loadOne(found.id, caller.schoolId))!);
    },
  );
};

/// Tells the teacher what became of their request, in the app.
async function notifyRequester(
  tx: Prisma.TransactionClient,
  request: Row,
  outcome: "approved" | "denied",
  note: string | null,
) {
  const who = `${request.student.firstName} ${request.student.lastName}`;
  await tx.notification.createMany({
    data: [
      {
        userId: request.requestedById,
        type: "EXCUSE_DECIDED" as const,
        title: `${request.code.code} ${outcome} for ${who}`,
        body: `Your request to excuse ${who} from "${request.assignment.name}" was ${outcome}${note ? `: ${note}` : "."}`,
        link: "/excuses",
        dedupeKey: `excuse-decided:${request.id}`,
      },
    ],
    skipDuplicates: true,
  });
}
