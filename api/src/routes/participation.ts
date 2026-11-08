import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { prisma } from "../lib/prisma.js";
import { errorSchema, idParam } from "../lib/http.js";
import { isAdmin, requireSection, requireStaff } from "../lib/access.js";
import { badRequest, notFound } from "../lib/errors.js";
import { writeScores, type ScoreWrite } from "../lib/scores.js";
import {
  ABSENT_CODE,
  PARTICIPATION_LEVELS,
  POINTS_POSSIBLE,
  commentsFor,
  dayAssignment,
  findDayAssignment,
  findSetup,
  parseDay,
} from "../lib/participation.js";

const dayField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-11-09");

const studentRow = z.object({
  studentId: z.string(),
  name: z.string(),
  /// 0 to 4, or null when no tap has been made today.
  points: z.number().nullable(),
  absent: z.boolean(),
  comment: z.string().nullable(),
});

const commentSchema = z.object({ id: z.string(), text: z.string() });

type Row = z.infer<typeof studentRow>;

const displayName = (s: { firstName: string; lastName: string; preferredName: string | null }) =>
  `${s.preferredName ?? s.firstName} ${s.lastName}`;

/// The phone app's side of the gradebook: pick a class, tap how each student did today.
export const participationRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  async function absentCode(schoolId: string) {
    const code = await prisma.gradeCode.findFirst({
      where: { schoolId, code: ABSENT_CODE, isActive: true },
    });
    if (!code) throw badRequest("This school has no ABS grade code to mark absence with");
    return code;
  }

  async function roster(sectionId: string) {
    const enrollments = await prisma.enrollment.findMany({
      where: { sectionId, droppedOn: null, student: { isActive: true } },
      include: { student: true },
    });
    return enrollments
      .map((e) => e.student)
      .sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));
  }

  async function marksFor(assignmentId: string | null): Promise<Map<string, Row>> {
    const out = new Map<string, Row>();
    if (!assignmentId) return out;
    const scores = await prisma.score.findMany({
      where: { assignmentId },
      include: { code: true },
    });
    for (const score of scores) {
      out.set(score.studentId, {
        studentId: score.studentId,
        name: "",
        points: score.points === null ? null : Number(score.points),
        absent: score.code?.code === ABSENT_CODE,
        comment: score.comment,
      });
    }
    return out;
  }

  app.get(
    "/participation/classes",
    {
      schema: {
        tags: ["participation"],
        summary: "The classes you can take participation in",
        security: [{ bearerAuth: [] }],
        response: {
          200: z.object({
            classes: z.array(
              z.object({
                id: z.string(),
                name: z.string(),
                room: z.string().nullable(),
                studentCount: z.number(),
                ready: z.boolean(),
                /// Why participation can't be taken yet, when it can't.
                issue: z.string().nullable(),
              }),
            ),
          }),
          403: errorSchema,
        },
      },
    },
    async (request) => {
      requireStaff(request.caller);
      const sections = await prisma.courseSection.findMany({
        where: {
          schoolId: request.caller.schoolId,
          isActive: true,
          teachers: { some: { teacherId: request.caller.id } },
        },
        orderBy: { name: "asc" },
        include: { _count: { select: { enrollments: { where: { droppedOn: null } } } } },
      });

      const classes = [];
      for (const section of sections) {
        const setup = await findSetup(section.id, request.caller.schoolId);
        classes.push({
          id: section.id,
          name: section.name,
          room: section.room,
          studentCount: section._count.enrollments,
          ready: setup.ok,
          issue: setup.ok ? null : setup.reason,
        });
      }
      return { classes };
    },
  );

  app.get(
    "/participation/classes/:id",
    {
      schema: {
        tags: ["participation"],
        summary: "One class's roster for one day, with whatever has been tapped so far",
        security: [{ bearerAuth: [] }],
        params: idParam,
        querystring: z.object({ date: dayField }),
        response: {
          200: z.object({
            classId: z.string(),
            className: z.string(),
            date: z.string(),
            levels: z.array(z.object({ points: z.number(), label: z.string() })),
            students: z.array(studentRow),
            comments: z.array(commentSchema),
          }),
          400: errorSchema,
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request) => {
      requireStaff(request.caller);
      const section = await requireSection(request.caller, request.params.id, { write: true });
      const date = parseDay(request.query.date);
      if (!date) throw badRequest("Use a date like 2026-11-09");

      const setup = await findSetup(section.id, request.caller.schoolId);
      if (!setup.ok) throw badRequest(setup.reason);

      const assignment = await findDayAssignment(setup, date);
      const [students, marks, comments] = await Promise.all([
        roster(section.id),
        marksFor(assignment?.id ?? null),
        commentsFor(request.caller.id),
      ]);

      return {
        classId: section.id,
        className: section.name,
        date: request.query.date,
        levels: PARTICIPATION_LEVELS.map((l) => ({ points: l.points, label: l.label })),
        students: students.map((student) => ({
          studentId: student.id,
          name: displayName(student),
          points: marks.get(student.id)?.points ?? null,
          absent: marks.get(student.id)?.absent ?? false,
          comment: marks.get(student.id)?.comment ?? null,
        })),
        comments: comments.map((c) => ({ id: c.id, text: c.text })),
      };
    },
  );

  app.put(
    "/participation/classes/:id/marks",
    {
      schema: {
        tags: ["participation"],
        summary: "Record one student's participation for a day",
        description:
          "`points` 0-4 sets the tap and clears absence; `absent: true` marks the student absent (ABS) and leaves the average alone; `points: null` with `absent: false` clears the day. `comment` is the remark for the day, or null to remove it. The day's assignment is created on the first tap.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({
          date: dayField,
          studentId: z.string().uuid(),
          points: z.number().int().min(0).max(POINTS_POSSIBLE).nullable().optional(),
          absent: z.boolean().optional(),
          comment: z.string().trim().max(300).nullable().optional(),
        }),
        response: { 200: studentRow, 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      requireStaff(request.caller);
      const section = await requireSection(request.caller, request.params.id, { write: true });
      const date = parseDay(request.body.date);
      if (!date) throw badRequest("Use a date like 2026-11-09");

      const enrolled = await prisma.enrollment.findFirst({
        where: { sectionId: section.id, studentId: request.body.studentId, droppedOn: null },
        include: { student: true },
      });
      if (!enrolled) throw notFound("Student in this class");

      const setup = await findSetup(section.id, request.caller.schoolId);
      if (!setup.ok) throw badRequest(setup.reason);
      const assignment = await dayAssignment(setup, date);

      const write: ScoreWrite = { assignmentId: assignment.id, studentId: enrolled.studentId };
      const { points, absent, comment } = request.body;
      if (absent === true) {
        write.points = null;
        write.codeId = (await absentCode(request.caller.schoolId)).id;
      } else {
        if (points !== undefined) write.points = points;
        // A tap, or an explicit "not absent", lifts the absent mark.
        if (points !== undefined || absent === false) write.codeId = null;
      }
      if (comment !== undefined) write.comment = comment && comment.length > 0 ? comment : null;

      await writeScores([write], {
        actorId: request.caller.id,
        schoolId: request.caller.schoolId,
        source: "MANUAL",
        canApprove: isAdmin(request.caller),
        log: request.log,
      });

      const mark = (await marksFor(assignment.id)).get(enrolled.studentId);
      return {
        studentId: enrolled.studentId,
        name: displayName(enrolled.student),
        points: mark?.points ?? null,
        absent: mark?.absent ?? false,
        comment: mark?.comment ?? null,
      };
    },
  );

  app.post(
    "/participation/classes/:id/marks/fill",
    {
      schema: {
        tags: ["participation"],
        summary: "Give every student with no tap yet the same level",
        description:
          "For the start of a class where most students will simply be 'Good': fill the room, then change the exceptions. Students already tapped, or marked absent, are left alone.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({ date: dayField, points: z.number().int().min(0).max(POINTS_POSSIBLE) }),
        response: { 200: z.object({ filled: z.number() }), 400: errorSchema, 403: errorSchema },
      },
    },
    async (request) => {
      requireStaff(request.caller);
      const section = await requireSection(request.caller, request.params.id, { write: true });
      const date = parseDay(request.body.date);
      if (!date) throw badRequest("Use a date like 2026-11-09");

      const setup = await findSetup(section.id, request.caller.schoolId);
      if (!setup.ok) throw badRequest(setup.reason);
      const assignment = await dayAssignment(setup, date);

      const [students, marks] = await Promise.all([roster(section.id), marksFor(assignment.id)]);
      const writes: ScoreWrite[] = students
        .filter((s) => {
          const mark = marks.get(s.id);
          return !mark || (mark.points === null && !mark.absent);
        })
        .map((s) => ({
          assignmentId: assignment.id,
          studentId: s.id,
          points: request.body.points,
          codeId: null,
        }));
      if (writes.length > 0) {
        await writeScores(writes, {
          actorId: request.caller.id,
          schoolId: request.caller.schoolId,
          source: "MANUAL",
          canApprove: isAdmin(request.caller),
          log: request.log,
        });
      }
      return { filled: writes.length };
    },
  );

  // --- The teacher's own one-tap remarks --------------------------------------

  app.get(
    "/participation/comments",
    {
      schema: {
        tags: ["participation"],
        summary: "Your list of one-tap remarks",
        security: [{ bearerAuth: [] }],
        response: { 200: z.object({ comments: z.array(commentSchema) }), 403: errorSchema },
      },
    },
    async (request) => {
      requireStaff(request.caller);
      const comments = await commentsFor(request.caller.id);
      return { comments: comments.map((c) => ({ id: c.id, text: c.text })) };
    },
  );

  app.post(
    "/participation/comments",
    {
      schema: {
        tags: ["participation"],
        summary: "Add a remark to your list",
        security: [{ bearerAuth: [] }],
        body: z.object({ text: z.string().trim().min(1).max(300) }),
        response: { 201: commentSchema, 400: errorSchema, 403: errorSchema },
      },
    },
    async (request, reply) => {
      requireStaff(request.caller);
      const existing = await commentsFor(request.caller.id);
      if (existing.length >= 40) throw badRequest("Your list can hold up to 40 remarks");
      const created = await prisma.participationComment.create({
        data: {
          userId: request.caller.id,
          text: request.body.text,
          sortOrder: (existing.at(-1)?.sortOrder ?? 0) + 1,
        },
      });
      return reply.code(201).send({ id: created.id, text: created.text });
    },
  );

  app.patch(
    "/participation/comments/:id",
    {
      schema: {
        tags: ["participation"],
        summary: "Reword one of your remarks",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({ text: z.string().trim().min(1).max(300) }),
        response: { 200: commentSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      requireStaff(request.caller);
      const row = await prisma.participationComment.findFirst({
        where: { id: request.params.id, userId: request.caller.id },
      });
      if (!row) throw notFound("Remark");
      const updated = await prisma.participationComment.update({
        where: { id: row.id },
        data: { text: request.body.text },
      });
      return { id: updated.id, text: updated.text };
    },
  );

  app.delete(
    "/participation/comments/:id",
    {
      schema: {
        tags: ["participation"],
        summary: "Remove one of your remarks",
        description: "Marks that already carry the text keep it.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: { 204: z.null(), 403: errorSchema },
      },
    },
    async (request, reply) => {
      requireStaff(request.caller);
      await prisma.participationComment.deleteMany({
        where: { id: request.params.id, userId: request.caller.id },
      });
      return reply.code(204).send(null);
    },
  );
};
