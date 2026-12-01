import { DeleteObjectsCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { env } from "../env.js";
import { s3 } from "../lib/aws.js";
import { AppError, forbidden, notFound } from "../lib/errors.js";
import { errorSchema } from "../lib/http.js";
import { prisma } from "../lib/prisma.js";

/// A link is made the moment a teacher clicks, so it only has to outlive the click.
/// This is what lets homework stay viewable indefinitely: nothing long-lived is
/// ever handed out.
const LINK_SECONDS = 5 * 60;

const storedFileSchema = z.object({
  name: z.string(),
  key: z.string(),
  size: z.number(),
  contentType: z.string(),
});

/// Photos and PDFs open in the browser tab; everything else is a download.
function opensInBrowser(contentType: string) {
  if (contentType === "image/heic" || contentType === "image/heif") return false;
  return (
    contentType.startsWith("image/") ||
    contentType === "application/pdf" ||
    contentType === "text/plain"
  );
}

interface Viewer {
  sub: string;
  role: string;
  email: string;
}

/// The classes whose homework a person may see, as two lists. A submission belongs to
/// a class, and a class names its teachers by account: a teacher sees the classes they
/// teach, an administrator every class. Anything handed in to one of the retired
/// standalone classes (from before classes had teachers, matched by a typed email) has
/// no teacher to show it to, so only an administrator sees it.
async function visibleClasses(viewer: Viewer) {
  const admin = viewer.role === "ADMIN";

  const sections = await prisma.courseSection.findMany({
    where: {
      // A class that stopped taking homework keeps the work already handed in.
      OR: [{ acceptsHomework: true }, { homework: { some: {} } }],
      ...(admin ? {} : { teachers: { some: { teacherId: viewer.sub } } }),
    },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });

  // Only classes that still hold submissions: a retired row with none is just clutter.
  const standalone = admin
    ? await prisma.dropboxClass.findMany({
        where: { submissions: { some: {} } },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      })
    : [];

  return { sections, standalone };
}

const submissionAccess = {
  section: { select: { teachers: { select: { teacherId: true } } } },
} as const;

/// Whether this person may open or change one submission: the same rule as the list,
/// applied to a single row. A teacher is a teacher of the class, by account.
function canSee(
  viewer: Viewer,
  submission: { section: { teachers: { teacherId: string }[] } | null },
) {
  if (viewer.role === "ADMIN") return true;
  return !!submission.section?.teachers.some((t) => t.teacherId === viewer.sub);
}

export const homeworkRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.requireRole("ADMIN", "TEACHER"));

  app.get(
    "/homework",
    {
      schema: {
        tags: ["homework"],
        summary: "Homework handed in through the dropbox, newest first",
        security: [{ bearerAuth: [] }],
        querystring: z.object({
          classId: z.string().uuid().optional(),
          assignmentId: z.string().uuid().optional(),
          /// "open" (the default) hides what a teacher has ticked off as completed.
          show: z.enum(["open", "all"]).default("open"),
          limit: z.coerce.number().int().min(1).max(200).default(100),
        }),
        response: {
          200: z.object({
            classes: z.array(z.object({ id: z.string(), name: z.string() })),
            assignment: z.object({ id: z.string(), name: z.string(), code: z.string().nullable() }).nullable(),
            submissions: z.array(
              z.object({
                id: z.string(),
                classId: z.string(),
                className: z.string(),
                assignmentId: z.string().nullable(),
                /// The assignment's ID as it was when the work was handed in.
                assignmentCode: z.string().nullable(),
                studentName: z.string(),
                /// Whether the typed name was exactly a child enrolled in the class.
                studentMatched: z.boolean(),
                studentId: z.string().nullable(),
                assignment: z.string().nullable(),
                note: z.string().nullable(),
                files: z.array(storedFileSchema.pick({ name: true, size: true, contentType: true })),
                createdAt: z.string(),
                completedAt: z.string().nullable(),
              }),
            ),
            hasMore: z.boolean(),
            /// Across the chosen class and assignment, whatever `show` is.
            openCount: z.number(),
            completedCount: z.number(),
          }),
        },
      },
    },
    async (request) => {
      const { sections, standalone } = await visibleClasses(request.user);
      const sectionIds = sections.map((s) => s.id);
      const standaloneIds = standalone.map((c) => c.id);

      const { classId, assignmentId, show } = request.query;
      const inScope = classId
        ? sectionIds.includes(classId)
          ? { sectionId: classId }
          : standaloneIds.includes(classId)
            ? { classId }
            : { id: "none" }
        : { OR: [{ sectionId: { in: sectionIds } }, { classId: { in: standaloneIds } }] };
      const base = { AND: [inScope, assignmentId ? { assignmentId } : {}] };

      const [rows, openCount, completedCount, filterAssignment] = await Promise.all([
        prisma.dropboxSubmission.findMany({
          where: { ...base, ...(show === "open" ? { completedAt: null } : {}) },
          orderBy: { createdAt: "desc" },
          take: request.query.limit + 1,
          include: { class: { select: { name: true } }, section: { select: { name: true } } },
        }),
        prisma.dropboxSubmission.count({ where: { ...base, completedAt: null } }),
        prisma.dropboxSubmission.count({ where: { ...base, completedAt: { not: null } } }),
        assignmentId
          ? prisma.assignment.findFirst({
              where: {
                id: assignmentId,
                gradebook: { sectionId: { in: sectionIds } },
              },
              select: { id: true, name: true, code: true },
            })
          : null,
      ]);

      return {
        classes: [...sections, ...standalone].sort((a, b) => a.name.localeCompare(b.name)),
        assignment: filterAssignment,
        hasMore: rows.length > request.query.limit,
        openCount,
        completedCount,
        submissions: rows.slice(0, request.query.limit).map((row) => ({
          id: row.id,
          classId: (row.sectionId ?? row.classId)!,
          className: row.section?.name ?? row.class?.name ?? "(removed class)",
          assignmentId: row.assignmentId,
          assignmentCode: row.assignmentCode,
          studentName: row.studentName,
          studentMatched: row.studentId !== null,
          studentId: row.studentId,
          assignment: row.assignment,
          note: row.note,
          files: z
            .array(storedFileSchema)
            .parse(row.files)
            .map(({ name, size, contentType }) => ({ name, size, contentType })),
          createdAt: row.createdAt.toISOString(),
          completedAt: row.completedAt?.toISOString() ?? null,
        })),
      };
    },
  );

  app.patch(
    "/homework/:submissionId",
    {
      schema: {
        tags: ["homework"],
        summary: "Tick a submission off as completed, or bring it back",
        security: [{ bearerAuth: [] }],
        params: z.object({ submissionId: z.string().uuid() }),
        body: z.object({ completed: z.boolean() }),
        response: {
          200: z.object({ id: z.string(), completedAt: z.string().nullable() }),
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request) => {
      const submission = await prisma.dropboxSubmission.findUnique({
        where: { id: request.params.submissionId },
        include: submissionAccess,
      });
      if (!submission) throw notFound("Submission");
      if (!canSee(request.user, submission)) {
        throw forbidden("That homework was handed in to another teacher's class");
      }

      const updated = await prisma.dropboxSubmission.update({
        where: { id: submission.id },
        data: { completedAt: request.body.completed ? (submission.completedAt ?? new Date()) : null },
        select: { id: true, completedAt: true },
      });
      return { id: updated.id, completedAt: updated.completedAt?.toISOString() ?? null };
    },
  );

  app.delete(
    "/homework/:submissionId",
    {
      schema: {
        tags: ["homework"],
        summary: "Delete a submission and its files (an accident, or unreadable)",
        security: [{ bearerAuth: [] }],
        params: z.object({ submissionId: z.string().uuid() }),
        response: { 204: z.null(), 403: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      const submission = await prisma.dropboxSubmission.findUnique({
        where: { id: request.params.submissionId },
        include: submissionAccess,
      });
      if (!submission) throw notFound("Submission");
      if (!canSee(request.user, submission)) {
        throw forbidden("That homework was handed in to another teacher's class");
      }

      // The record goes first: it is what the teacher sees and what must not come
      // back. The files are then removed on a best-effort basis. The dropbox's AWS
      // user may not be allowed to delete (it was set up to write and read only), in
      // which case the files stay in the private bucket, unlisted, and the keys are
      // in the log to be cleared by hand.
      await prisma.dropboxSubmission.delete({ where: { id: submission.id } });

      const keys = z.array(storedFileSchema).safeParse(submission.files);
      if (env.DROPBOX_BUCKET && keys.success && keys.data.length > 0) {
        try {
          const result = await s3.send(
            new DeleteObjectsCommand({
              Bucket: env.DROPBOX_BUCKET,
              Delete: { Objects: keys.data.map((f) => ({ Key: f.key })), Quiet: true },
            }),
          );
          if (result.Errors?.length) {
            request.log.warn(
              { submissionId: submission.id, errors: result.Errors },
              "homework: some files could not be deleted from the bucket",
            );
          }
        } catch (error) {
          request.log.warn(
            { err: error, submissionId: submission.id, keys: keys.data.map((f) => f.key) },
            "homework: files left in the bucket after deleting the submission",
          );
        }
      }
      return reply.code(204).send(null);
    },
  );

  app.get(
    "/homework/:submissionId/files/:index/link",
    {
      schema: {
        tags: ["homework"],
        summary: "A short-lived link to open or download one file",
        security: [{ bearerAuth: [] }],
        params: z.object({
          submissionId: z.string().uuid(),
          index: z.coerce.number().int().min(0).max(100),
        }),
        querystring: z.object({ download: z.coerce.boolean().default(false) }),
        response: { 200: z.object({ url: z.string() }), 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const submission = await prisma.dropboxSubmission.findUnique({
        where: { id: request.params.submissionId },
        include: submissionAccess,
      });
      if (!submission) throw notFound("Submission");
      if (!env.DROPBOX_BUCKET) {
        throw new AppError(503, "Service Unavailable", "The homework dropbox is not set up yet");
      }
      if (!canSee(request.user, submission)) {
        throw forbidden("That homework was handed in to another teacher's class");
      }

      const file = z.array(storedFileSchema).parse(submission.files)[request.params.index];
      if (!file) throw notFound("File");

      const inline = !request.query.download && opensInBrowser(file.contentType);
      const url = await getSignedUrl(
        s3,
        new GetObjectCommand({
          Bucket: env.DROPBOX_BUCKET,
          Key: file.key,
          ResponseContentType: file.contentType,
          ResponseContentDisposition: `${inline ? "inline" : "attachment"}; filename="${file.name}"`,
        }),
        { expiresIn: LINK_SECONDS },
      );
      return { url };
    },
  );
};
