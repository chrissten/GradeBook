import { randomUUID } from "node:crypto";
import { DeleteObjectsCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { env } from "../env.js";
import { s3 } from "../lib/aws.js";
import { AppError, forbidden, notFound } from "../lib/errors.js";
import { errorSchema } from "../lib/http.js";
import { prisma } from "../lib/prisma.js";
import { ALLOWED_EXTENSIONS, LIMITS, readUpload, storeFiles, submissionPrefix } from "../lib/dropbox.js";
import { fillAssignmentCodes } from "../lib/assignmentCodeDb.js";
import { clearPendingWhenMarked } from "../lib/scores.js";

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
          /// One child's work only: how the Grade Entry screen opens what a student handed in.
          studentId: z.string().uuid().optional(),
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
                /// What the student typed on the public page (or the class-list name, when a
                /// teacher filed it).
                studentName: z.string(),
                /// Whether the work belongs to a child in the class: the typed name matched one
                /// exactly, or a teacher attached it to one afterwards.
                studentMatched: z.boolean(),
                studentId: z.string().nullable(),
                /// That child's name as the class list has it, when there is one.
                enrolledName: z.string().nullable(),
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

      const { classId, assignmentId, studentId, show } = request.query;
      const inScope = classId
        ? sectionIds.includes(classId)
          ? { sectionId: classId }
          : standaloneIds.includes(classId)
            ? { classId }
            : { id: "none" }
        : { OR: [{ sectionId: { in: sectionIds } }, { classId: { in: standaloneIds } }] };
      const base = { AND: [inScope, assignmentId ? { assignmentId } : {}, studentId ? { studentId } : {}] };

      const [rows, openCount, completedCount, filterAssignment] = await Promise.all([
        prisma.dropboxSubmission.findMany({
          where: { ...base, ...(show === "open" ? { completedAt: null } : {}) },
          orderBy: { createdAt: "desc" },
          take: request.query.limit + 1,
          include: {
            class: { select: { name: true } },
            section: { select: { name: true } },
            student: { select: { firstName: true, lastName: true } },
          },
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
          enrolledName: row.student ? `${row.student.firstName} ${row.student.lastName}`.trim() : null,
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

  /// The classes a signed-in teacher may hand work in for (their own; an administrator, all), each
  /// with its assignments and its enrolled students, so the upload form needs no typing.
  app.get(
    "/homework/upload-options",
    {
      schema: {
        tags: ["homework"],
        summary: "What a teacher can pick from when handing work in for a student",
        security: [{ bearerAuth: [] }],
        response: {
          200: z.object({
            classes: z.array(
              z.object({
                id: z.string(),
                name: z.string(),
                assignments: z.array(
                  z.object({ id: z.string(), name: z.string(), code: z.string().nullable(), dueOn: z.string().nullable() }),
                ),
                students: z.array(z.object({ id: z.string(), name: z.string() })),
                /// For each student, the assignments already handed in or marked: shown green in the
                /// assignment list so it is plain what is still unrecorded.
                recorded: z.record(z.string(), z.array(z.string())),
              }),
            ),
            limits: z.object({ files: z.number(), fileBytes: z.number(), extensions: z.array(z.string()) }),
          }),
        },
      },
    },
    async (request) => {
      const { caller } = request;
      const sections = await prisma.courseSection.findMany({
        where: {
          schoolId: caller.schoolId,
          isActive: true,
          ...(caller.role === "ADMIN" ? {} : { teachers: { some: { teacherId: caller.id } } }),
        },
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          enrollments: {
            where: { droppedOn: null, student: { isActive: true } },
            select: { student: { select: { id: true, firstName: true, lastName: true } } },
          },
          gradebooks: {
            where: { isTemplate: false },
            select: {
              assignments: {
                where: { status: { not: "ARCHIVED" } },
                select: { id: true, name: true, code: true, dueOn: true, createdAt: true },
              },
            },
          },
        },
      });

      // What each student has already done: handed work in (through the dropbox or a teacher), or has
      // a mark that stands for work (points, or a code that is excused or waiting to be marked).
      // A "missing" or zero code is the opposite, so it does not count.
      const sectionIds = sections.map((s) => s.id);
      const [handedIn, marked] = await Promise.all([
        prisma.dropboxSubmission.findMany({
          where: { sectionId: { in: sectionIds }, assignmentId: { not: null }, studentId: { not: null } },
          select: { sectionId: true, studentId: true, assignmentId: true },
        }),
        prisma.score.findMany({
          where: {
            assignment: { gradebook: { sectionId: { in: sectionIds }, isTemplate: false } },
            OR: [{ points: { not: null } }, { code: { treatment: { in: ["EXCLUDED", "PENDING"] } } }],
          },
          select: { studentId: true, assignmentId: true, assignment: { select: { gradebook: { select: { sectionId: true } } } } },
        }),
      ]);
      const recordedBySection = new Map<string, Map<string, Set<string>>>();
      const note = (sectionId: string, studentId: string, assignmentId: string) => {
        const students = recordedBySection.get(sectionId) ?? new Map<string, Set<string>>();
        students.set(studentId, (students.get(studentId) ?? new Set<string>()).add(assignmentId));
        recordedBySection.set(sectionId, students);
      };
      for (const h of handedIn) if (h.sectionId && h.studentId && h.assignmentId) note(h.sectionId, h.studentId, h.assignmentId);
      for (const m of marked) {
        const sectionId = m.assignment.gradebook.sectionId;
        if (sectionId) note(sectionId, m.studentId, m.assignmentId);
      }

      return {
        limits: { files: LIMITS.files, fileBytes: LIMITS.fileBytes, extensions: ALLOWED_EXTENSIONS },
        classes: sections.map((section) => ({
          id: section.id,
          recorded: Object.fromEntries(
            [...(recordedBySection.get(section.id) ?? new Map<string, Set<string>>())].map(([studentId, ids]) => [studentId, [...ids]]),
          ),
          name: section.name,
          assignments: section.gradebooks
            .flatMap((g) => g.assignments)
            .sort((a, b) => (b.dueOn?.getTime() ?? 0) - (a.dueOn?.getTime() ?? 0) || b.createdAt.getTime() - a.createdAt.getTime())
            .map((a) => ({ id: a.id, name: a.name, code: a.code, dueOn: a.dueOn?.toISOString() ?? null })),
          students: section.enrollments
            .map(({ student }) => ({
              id: student.id,
              name: `${student.firstName} ${student.lastName}`.trim(),
              last: student.lastName,
              first: student.firstName,
            }))
            .sort((a, b) => a.last.localeCompare(b.last) || a.first.localeCompare(b.first))
            .map(({ id, name }) => ({ id, name })),
        })),
      };
    },
  );

  /// A teacher hands work in on a student's behalf (paper scanned by hand, or a student with no
  /// email of their own): the same filing as the public page, but the student is picked from the
  /// class list, so there is no name to mistype and the match is certain.
  app.post(
    "/homework/uploads",
    {
      schema: {
        tags: ["homework"],
        summary: "Hand work in for a student (signed in, multipart)",
        description:
          "Fields: `classId`, `assignmentId`, `studentId` (enrolled in the class), optional `note`, then one or more `files`. Filed in the dropbox bucket under the assignment's ID, recorded as a submission, and the assignment is marked handed in and waiting to be marked. No email is sent: the teacher is the one doing it.",
        security: [{ bearerAuth: [] }],
        response: {
          201: z.object({ id: z.string(), fileCount: z.number(), assignmentCode: z.string().nullable() }),
          400: errorSchema,
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request, reply) => {
      if (!env.DROPBOX_BUCKET) throw new AppError(503, "Service Unavailable", "The homework dropbox is not set up yet");
      if (!request.isMultipart()) throw new AppError(400, "Bad Request", "Send the files as a form upload");
      const { caller } = request;

      const { fields, files } = await readUpload(request);
      const parsed = z
        .object({
          classId: z.string().uuid("Choose a class"),
          assignmentId: z.string().uuid("Choose an assignment"),
          studentId: z.string().uuid("Choose a student"),
          note: z.string().max(1000).optional(),
        })
        .safeParse(fields);
      if (!parsed.success) throw new AppError(400, "Bad Request", parsed.error.issues[0]?.message ?? "Check the form");
      if (files.length === 0) throw new AppError(400, "Bad Request", "Choose at least one file to hand in");

      const section = await prisma.courseSection.findFirst({
        where: {
          id: parsed.data.classId,
          schoolId: caller.schoolId,
          ...(caller.role === "ADMIN" ? {} : { teachers: { some: { teacherId: caller.id } } }),
        },
        select: { id: true, name: true },
      });
      if (!section) throw forbidden("That is not one of your classes");

      const enrolment = await prisma.enrollment.findFirst({
        where: { sectionId: section.id, studentId: parsed.data.studentId, droppedOn: null },
        select: { student: { select: { id: true, firstName: true, lastName: true } } },
      });
      if (!enrolment) throw new AppError(400, "Bad Request", "That student is not in this class");

      const where = {
        id: parsed.data.assignmentId,
        status: { not: "ARCHIVED" as const },
        gradebook: { sectionId: section.id, isTemplate: false },
      };
      let assignment = await prisma.assignment.findFirst({ where, select: { id: true, name: true, code: true } });
      if (!assignment) throw new AppError(400, "Bad Request", "That assignment is not in this class");
      if (!assignment.code) {
        await fillAssignmentCodes(section.id);
        assignment = await prisma.assignment.findFirst({ where, select: { id: true, name: true, code: true } });
        if (!assignment) throw new AppError(400, "Bad Request", "That assignment is not in this class");
      }

      const studentName = `${enrolment.student.firstName} ${enrolment.student.lastName}`.trim();
      const submissionId = randomUUID();
      const stored = await storeFiles(
        submissionPrefix({ className: section.name, assignmentCode: assignment.code, studentName, submissionId }),
        files,
        {
          student: encodeURIComponent(studentName),
          "filed-by": "teacher",
          ...(assignment.code ? { "assignment-code": assignment.code } : {}),
        },
      );

      await prisma.dropboxSubmission.create({
        data: {
          id: submissionId,
          sectionId: section.id,
          assignmentId: assignment.id,
          assignmentCode: assignment.code,
          studentName,
          studentId: enrolment.student.id,
          assignment: assignment.name,
          note: parsed.data.note?.trim().slice(0, 1000) || null,
          files: stored as unknown as object,
        },
      });
      // Handed in and not marked yet, as with the public page; one already waiting keeps its date.
      await prisma.assignment.updateMany({ where: { id: assignment.id, pendingSince: null }, data: { pendingSince: new Date() } });

      return reply.code(201).send({ id: submissionId, fileCount: stored.length, assignmentCode: assignment.code });
    },
  );

  app.patch(
    "/homework/:submissionId",
    {
      schema: {
        tags: ["homework"],
        summary: "Tick a submission off as completed, or attach it to a child in the class",
        description:
          "`completed` ticks it off or brings it back. `studentId` attaches it to a child enrolled in the class: " +
          "for a typed name that matched nobody (\"Paul E Hunter\" for Paul Hunter), or one attached to the wrong child. " +
          "What the student typed is kept.",
        security: [{ bearerAuth: [] }],
        params: z.object({ submissionId: z.string().uuid() }),
        body: z
          .object({ completed: z.boolean().optional(), studentId: z.string().uuid().optional() })
          .refine((b) => b.completed !== undefined || b.studentId !== undefined, "Nothing to change"),
        response: {
          200: z.object({ id: z.string(), completedAt: z.string().nullable(), studentId: z.string().nullable() }),
          400: errorSchema,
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

      const { completed, studentId } = request.body;
      if (studentId !== undefined) {
        // Only a child on this class's list, past or present: work handed in before a child
        // dropped the class is still theirs.
        const enrolled = submission.sectionId
          ? await prisma.enrollment.findFirst({
              where: { sectionId: submission.sectionId, studentId },
              select: { id: true },
            })
          : null;
        if (!enrolled) throw new AppError(400, "Bad Request", "That student is not in this class");
      }

      const updated = await prisma.dropboxSubmission.update({
        where: { id: submission.id },
        data: {
          ...(completed !== undefined
            ? { completedAt: completed ? (submission.completedAt ?? new Date()) : null }
            : {}),
          ...(studentId !== undefined ? { studentId } : {}),
        },
        select: { id: true, completedAt: true, studentId: true },
      });
      // Ticking the last open hand-in Completed takes the assignment out of "waiting to be marked".
      if (submission.assignmentId) await clearPendingWhenMarked(prisma, [submission.assignmentId]);
      return {
        id: updated.id,
        completedAt: updated.completedAt?.toISOString() ?? null,
        studentId: updated.studentId,
      };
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
      // Deleting the one hand-in still waiting can leave the rest all marked.
      if (submission.assignmentId) await clearPendingWhenMarked(prisma, [submission.assignmentId]);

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
