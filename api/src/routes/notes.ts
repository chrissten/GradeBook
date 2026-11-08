import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { errorSchema, idParam } from "../lib/http.js";
import { requireAdmin, requireStaff } from "../lib/access.js";
import { badRequest, forbidden, notFound } from "../lib/errors.js";
import {
  canDeleteNote,
  canEditNote,
  canReadNote,
  canWriteNote,
  parseNoteDay,
  teachesStudent,
  type NoteVisibility,
} from "../lib/notes.js";

const kindSchema = z.enum(["NOTE", "STUDENT_CONVERSATION", "PARENT_CONVERSATION", "OTHER_CONVERSATION"]);
const dayField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-11-09");
const bodyField = z.string().trim().min(1, "Write something first").max(10_000);
const withField = z.string().trim().max(200);

const noteSchema = z.object({
  id: z.string(),
  studentId: z.string(),
  kind: kindSchema,
  withWhom: z.string().nullable(),
  body: z.string(),
  /// The day it happened, YYYY-MM-DD.
  noteDate: z.string(),
  authorId: z.string(),
  authorName: z.string(),
  authorRole: z.enum(["ADMIN", "TEACHER"]),
  mine: z.boolean(),
  canEdit: z.boolean(),
  canDelete: z.boolean(),
  edited: z.boolean(),
  createdAt: z.string(),
  /// Only an administrator ever sees a deleted note.
  deleted: z.boolean(),
  deletedByName: z.string().nullable(),
});

const settingsSchema = z.object({
  teachersSeeTeacherNotes: z.boolean(),
  teachersSeeAdminNotes: z.boolean(),
});

type NoteRow = Prisma.StudentNoteGetPayload<{
  include: { author: true; events: { select: { action: true } } };
}>;

/// Notes about a student, kept private to the people entitled to read them. See
/// lib/notes.ts for the rules; every read and write here goes through them.
export const noteRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  async function settingsFor(schoolId: string): Promise<NoteVisibility> {
    const school = await prisma.school.findUnique({
      where: { id: schoolId },
      select: { teachersSeeTeacherNotes: true, teachersSeeAdminNotes: true },
    });
    return school ?? { teachersSeeTeacherNotes: false, teachersSeeAdminNotes: false };
  }

  async function serialize(
    notes: NoteRow[],
    viewer: { id: string; role: "ADMIN" | "TEACHER" },
  ): Promise<z.infer<typeof noteSchema>[]> {
    const removers = notes.map((n) => n.deletedById).filter((id): id is string => id !== null);
    const people = removers.length
      ? await prisma.user.findMany({ where: { id: { in: removers } }, select: { id: true, firstName: true, lastName: true } })
      : [];
    const nameOf = new Map(people.map((p) => [p.id, `${p.firstName} ${p.lastName}`]));

    return notes.map((note) => {
      const facts = { authorId: note.authorId, authorRole: note.authorRole };
      return {
        id: note.id,
        studentId: note.studentId,
        kind: note.kind,
        withWhom: note.withWhom,
        body: note.body,
        noteDate: note.noteDate.toISOString().slice(0, 10),
        authorId: note.authorId,
        authorName: `${note.author.firstName} ${note.author.lastName}`,
        authorRole: note.authorRole === "ADMIN" ? "ADMIN" : "TEACHER",
        mine: note.authorId === viewer.id,
        canEdit: note.deletedAt === null && canEditNote(viewer, facts),
        canDelete: note.deletedAt === null && canDeleteNote(viewer, facts),
        edited: note.events.some((e) => e.action === "EDITED"),
        createdAt: note.createdAt.toISOString(),
        deleted: note.deletedAt !== null,
        deletedByName: note.deletedById ? (nameOf.get(note.deletedById) ?? null) : null,
      };
    });
  }

  /// A student in the caller's school, or a plain "not found": a teacher is not told
  /// whether a child they have nothing to do with exists.
  async function studentInSchool(schoolId: string, studentId: string) {
    const student = await prisma.student.findFirst({
      where: { id: studentId, schoolId },
      select: { id: true, firstName: true, lastName: true, preferredName: true, gradeLevel: true },
    });
    if (!student) throw notFound("Student");
    return student;
  }

  const include = { author: true, events: { select: { action: true } } } as const;

  app.get(
    "/students/:id/notes",
    {
      schema: {
        tags: ["notes"],
        summary: "The notes about a student that the caller may read",
        description:
          "Staff only. A teacher sees their own notes, plus other staff's when the school has allowed it and the student is in one of their classes. An administrator sees everything, and with `includeDeleted` the notes that were removed.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        querystring: z.object({ includeDeleted: z.enum(["true"]).optional() }),
        response: {
          200: z.object({
            student: z.object({ id: z.string(), name: z.string(), gradeLevel: z.string().nullable() }),
            notes: z.array(noteSchema),
            canAdd: z.boolean(),
          }),
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request) => {
      requireStaff(request.caller);
      const viewer = { id: request.caller.id, role: request.caller.role as "ADMIN" | "TEACHER" };
      const student = await studentInSchool(request.caller.schoolId, request.params.id);

      const [teaches, settings] = await Promise.all([
        viewer.role === "TEACHER" ? teachesStudent(viewer.id, student.id) : Promise.resolve(true),
        settingsFor(request.caller.schoolId),
      ]);

      const wantDeleted = viewer.role === "ADMIN" && request.query.includeDeleted === "true";
      const rows = await prisma.studentNote.findMany({
        where: { studentId: student.id, ...(wantDeleted ? {} : { deletedAt: null }) },
        include,
        orderBy: [{ noteDate: "desc" }, { createdAt: "desc" }],
      });
      const readable = rows.filter((n) => canReadNote(viewer, n, settings, teaches));

      // A teacher with no class tie to the child and nothing of their own to read is told
      // nothing at all, not even that the child exists.
      if (viewer.role === "TEACHER" && !teaches && readable.length === 0) throw notFound("Student");

      return {
        student: {
          id: student.id,
          name: `${student.preferredName ?? student.firstName} ${student.lastName}`,
          gradeLevel: student.gradeLevel,
        },
        notes: await serialize(readable, viewer),
        canAdd: canWriteNote(viewer, teaches),
      };
    },
  );

  app.post(
    "/students/:id/notes",
    {
      schema: {
        tags: ["notes"],
        summary: "Write a note about a student",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({
          kind: kindSchema.default("NOTE"),
          withWhom: withField.optional(),
          body: bodyField,
          noteDate: dayField,
        }),
        response: { 201: noteSchema, 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      requireStaff(request.caller);
      const viewer = { id: request.caller.id, role: request.caller.role as "ADMIN" | "TEACHER" };
      const student = await studentInSchool(request.caller.schoolId, request.params.id);

      const teaches = viewer.role === "TEACHER" ? await teachesStudent(viewer.id, student.id) : true;
      if (!canWriteNote(viewer, teaches)) throw forbidden("You can only write notes about students in your own classes");

      const noteDate = parseNoteDay(request.body.noteDate);
      if (!noteDate) throw badRequest("Use a date like 2026-11-09");

      const created = await prisma.$transaction(async (tx) => {
        const note = await tx.studentNote.create({
          data: {
            studentId: student.id,
            authorId: viewer.id,
            authorRole: viewer.role,
            kind: request.body.kind,
            withWhom: request.body.withWhom || null,
            body: request.body.body,
            noteDate,
          },
          include,
        });
        await tx.studentNoteEvent.create({ data: { noteId: note.id, actorId: viewer.id, action: "CREATED" } });
        return note;
      });
      return reply.code(201).send((await serialize([created], viewer))[0]);
    },
  );

  app.patch(
    "/notes/:id",
    {
      schema: {
        tags: ["notes"],
        summary: "Change a note you wrote",
        description: "Only the author edits a note. What it said before is kept in its history.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({
          kind: kindSchema.optional(),
          withWhom: withField.nullable().optional(),
          body: bodyField.optional(),
          noteDate: dayField.optional(),
        }),
        response: { 200: noteSchema, 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      requireStaff(request.caller);
      const viewer = { id: request.caller.id, role: request.caller.role as "ADMIN" | "TEACHER" };

      const note = await prisma.studentNote.findFirst({
        where: { id: request.params.id, deletedAt: null, student: { schoolId: request.caller.schoolId } },
        include,
      });
      // Someone else's note is reported as missing, so its existence isn't confirmed.
      if (!note || !canEditNote(viewer, note)) throw notFound("Note");

      const noteDate = request.body.noteDate ? parseNoteDay(request.body.noteDate) : undefined;
      if (request.body.noteDate && !noteDate) throw badRequest("Use a date like 2026-11-09");

      const next = {
        kind: request.body.kind ?? note.kind,
        withWhom: request.body.withWhom === undefined ? note.withWhom : request.body.withWhom || null,
        body: request.body.body ?? note.body,
        noteDate: noteDate ?? note.noteDate,
      };
      const changed =
        next.kind !== note.kind ||
        next.withWhom !== note.withWhom ||
        next.body !== note.body ||
        next.noteDate.getTime() !== note.noteDate.getTime();

      if (!changed) return (await serialize([note], viewer))[0];

      const updated = await prisma.$transaction(async (tx) => {
        await tx.studentNoteEvent.create({
          data: {
            noteId: note.id,
            actorId: viewer.id,
            action: "EDITED",
            before: {
              kind: note.kind,
              withWhom: note.withWhom,
              body: note.body,
              noteDate: note.noteDate.toISOString().slice(0, 10),
            },
          },
        });
        return tx.studentNote.update({ where: { id: note.id }, data: next, include });
      });
      return (await serialize([updated], viewer))[0];
    },
  );

  app.delete(
    "/notes/:id",
    {
      schema: {
        tags: ["notes"],
        summary: "Remove a note",
        description:
          "The author may remove their own note; an administrator may remove any. The note is hidden, not erased: an administrator can still see it, who removed it, and what it said.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: { 204: z.null(), 403: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      requireStaff(request.caller);
      const viewer = { id: request.caller.id, role: request.caller.role as "ADMIN" | "TEACHER" };

      const note = await prisma.studentNote.findFirst({
        where: { id: request.params.id, deletedAt: null, student: { schoolId: request.caller.schoolId } },
      });
      const settings = await settingsFor(request.caller.schoolId);
      const teaches = note && viewer.role === "TEACHER" ? await teachesStudent(viewer.id, note.studentId) : true;
      // A note the caller couldn't read is a note they've never heard of.
      if (!note || !canReadNote(viewer, note, settings, teaches)) throw notFound("Note");
      if (!canDeleteNote(viewer, note)) throw forbidden("Only the author or an administrator can remove a note");

      await prisma.$transaction([
        prisma.studentNoteEvent.create({
          data: {
            noteId: note.id,
            actorId: viewer.id,
            action: "DELETED",
            before: {
              kind: note.kind,
              withWhom: note.withWhom,
              body: note.body,
              noteDate: note.noteDate.toISOString().slice(0, 10),
            },
          },
        }),
        prisma.studentNote.update({ where: { id: note.id }, data: { deletedAt: new Date(), deletedById: viewer.id } }),
      ]);
      return reply.code(204).send(null);
    },
  );

  app.get(
    "/notes/:id/history",
    {
      schema: {
        tags: ["notes"],
        summary: "Who wrote, changed and removed a note, and what it said before",
        description: "Administrators only.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: {
          200: z.object({
            events: z.array(
              z.object({
                id: z.string(),
                action: z.enum(["CREATED", "EDITED", "DELETED"]),
                actorName: z.string(),
                at: z.string(),
                before: z
                  .object({
                    kind: z.string().optional(),
                    withWhom: z.string().nullable().optional(),
                    body: z.string().optional(),
                    noteDate: z.string().optional(),
                  })
                  .nullable(),
              }),
            ),
          }),
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      const note = await prisma.studentNote.findFirst({
        where: { id: request.params.id, student: { schoolId: request.caller.schoolId } },
        select: { id: true },
      });
      if (!note) throw notFound("Note");

      const events = await prisma.studentNoteEvent.findMany({
        where: { noteId: note.id },
        include: { actor: { select: { firstName: true, lastName: true } } },
        orderBy: { at: "asc" },
      });
      return {
        events: events.map((e) => ({
          id: e.id,
          action: e.action,
          actorName: `${e.actor.firstName} ${e.actor.lastName}`,
          at: e.at.toISOString(),
          before: (e.before as Record<string, string | null> | null) ?? null,
        })),
      };
    },
  );

  app.get(
    "/note-settings",
    {
      schema: {
        tags: ["notes"],
        summary: "Who may read other staff's notes",
        security: [{ bearerAuth: [] }],
        response: { 200: settingsSchema, 403: errorSchema },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      return settingsFor(request.caller.schoolId);
    },
  );

  app.patch(
    "/note-settings",
    {
      schema: {
        tags: ["notes"],
        summary: "Let teachers read other teachers' notes, and/or administrators' notes",
        description:
          "Both default to off. Either way a teacher only reads about students in their own classes, and a student or parent never reads a note.",
        security: [{ bearerAuth: [] }],
        body: settingsSchema.partial(),
        response: { 200: settingsSchema, 403: errorSchema },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      const updated = await prisma.school.update({
        where: { id: request.caller.schoolId },
        data: request.body,
        select: { teachersSeeTeacherNotes: true, teachersSeeAdminNotes: true },
      });
      return updated;
    },
  );
};
