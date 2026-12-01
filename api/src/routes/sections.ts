import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { prisma } from "../lib/prisma.js";
import { errorSchema, idParam } from "../lib/http.js";
import { serializeSection, serializeStudent } from "../lib/serialize.js";
import {
  requireAdmin,
  requireSection,
  requireStaff,
  sectionIdsForTeacher,
  studentIdsForFamily,
} from "../lib/access.js";
import { badRequest, notFound } from "../lib/errors.js";

/// The class part of an assignment ID: letters, digits, dots and dashes (no underscore, which
/// separates the parts of the ID).
const classIdCode = z
  .string()
  .max(20)
  .regex(/^[A-Za-z0-9][A-Za-z0-9.-]*$/, "Use letters and digits only, such as Alg2");

const sectionSchema = z.object({
  id: z.string(),
  name: z.string(),
  subject: z.string().nullable(),
  /// The class part of its assignment IDs (the "Alg2" of 2627_Alg2_5.1_Exercises), or null until one is made.
  idCode: z.string().nullable(),
  period: z.string().nullable(),
  room: z.string().nullable(),
  gradeLevel: z.string().nullable(),
  isActive: z.boolean(),
  acceptsHomework: z.boolean(),
  weeklyProgressReport: z.boolean(),
  studentCount: z.number().nullable(),
  teacherIds: z.array(z.string()).nullable(),
});

/// "Class" in the UI, `CourseSection` in the database — the word is reserved in
/// JavaScript, and the API speaks the same language as the people using it.
export const sectionRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  app.get(
    "/classes",
    {
      schema: {
        tags: ["classes"],
        summary: "List classes the caller is attached to",
        security: [{ bearerAuth: [] }],
        querystring: z.object({ includeInactive: z.coerce.boolean().default(false) }),
        response: { 200: z.object({ classes: z.array(sectionSchema) }) },
      },
    },
    async (request) => {
      const { caller } = request;
      const scope =
        caller.role === "ADMIN"
          ? {}
          : caller.role === "TEACHER"
            ? { id: { in: await sectionIdsForTeacher(caller.id) } }
            : {
                enrollments: {
                  some: { studentId: { in: await studentIdsForFamily(caller) }, droppedOn: null },
                },
              };

      const sections = await prisma.courseSection.findMany({
        where: {
          schoolId: caller.schoolId,
          isActive: request.query.includeInactive ? undefined : true,
          ...scope,
        },
        include: {
          teachers: { select: { teacherId: true } },
          _count: { select: { enrollments: { where: { droppedOn: null } } } },
        },
        orderBy: [{ name: "asc" }],
      });

      return { classes: sections.map(serializeSection) };
    },
  );

  app.post(
    "/classes",
    {
      schema: {
        tags: ["classes"],
        summary: "Create a class",
        security: [{ bearerAuth: [] }],
        body: z.object({
          name: z.string().min(1),
          subject: z.string().optional(),
          idCode: classIdCode.optional(),
          period: z.string().optional(),
          room: z.string().optional(),
          gradeLevel: z.string().optional(),
          teacherIds: z.array(z.string().uuid()).default([]),
        }),
        response: { 201: sectionSchema, 403: errorSchema },
      },
    },
    async (request, reply) => {
      requireAdmin(request.caller);
      const { teacherIds, ...rest } = request.body;

      const section = await prisma.courseSection.create({
        data: {
          schoolId: request.caller.schoolId,
          ...rest,
          teachers: {
            // The first teacher named is the lead, and owns the gradebook.
            create: teacherIds.map((teacherId, index) => ({ teacherId, isPrimary: index === 0 })),
          },
        },
        include: {
          teachers: { select: { teacherId: true } },
          _count: { select: { enrollments: true } },
        },
      });

      return reply.code(201).send(serializeSection(section));
    },
  );

  app.patch(
    "/classes/:id",
    {
      schema: {
        tags: ["classes"],
        summary: "Update a class",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({
          name: z.string().min(1).optional(),
          subject: z.string().nullable().optional(),
          idCode: classIdCode.nullable().optional(),
          period: z.string().nullable().optional(),
          room: z.string().nullable().optional(),
          gradeLevel: z.string().nullable().optional(),
          isActive: z.boolean().optional(),
          acceptsHomework: z.boolean().optional(),
          weeklyProgressReport: z.boolean().optional(),
        }),
        response: { 200: sectionSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      const section = await prisma.courseSection.findFirst({
        where: { id: request.params.id, schoolId: request.caller.schoolId },
      });
      if (!section) throw notFound("Class");

      const updated = await prisma.courseSection.update({
        where: { id: section.id },
        data: request.body,
        include: {
          teachers: { select: { teacherId: true } },
          _count: { select: { enrollments: { where: { droppedOn: null } } } },
        },
      });
      return serializeSection(updated);
    },
  );

  app.put(
    "/classes/:id/teachers/:teacherId",
    {
      schema: {
        tags: ["classes"],
        summary: "Add or update a teacher on a class",
        security: [{ bearerAuth: [] }],
        params: idParam.extend({ teacherId: z.string().uuid() }),
        body: z.object({ isPrimary: z.boolean().default(false) }),
        response: { 204: z.null(), 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      requireAdmin(request.caller);
      const { id: sectionId, teacherId } = request.params;

      const teacher = await prisma.user.findFirst({
        where: { id: teacherId, schoolId: request.caller.schoolId },
      });
      if (!teacher) throw notFound("Account");
      if (teacher.role !== "TEACHER" && teacher.role !== "ADMIN") {
        throw badRequest("Only a teacher or administrator can be assigned to a class");
      }

      await prisma.$transaction(async (tx) => {
        if (request.body.isPrimary) {
          await tx.sectionTeacher.updateMany({ where: { sectionId }, data: { isPrimary: false } });
        }
        await tx.sectionTeacher.upsert({
          where: { sectionId_teacherId: { sectionId, teacherId } },
          create: { sectionId, teacherId, isPrimary: request.body.isPrimary },
          update: { isPrimary: request.body.isPrimary },
        });
      });

      return reply.code(204).send(null);
    },
  );

  app.delete(
    "/classes/:id/teachers/:teacherId",
    {
      schema: {
        tags: ["classes"],
        summary: "Remove a teacher from a class",
        security: [{ bearerAuth: [] }],
        params: idParam.extend({ teacherId: z.string().uuid() }),
        response: { 204: z.null(), 403: errorSchema },
      },
    },
    async (request, reply) => {
      requireAdmin(request.caller);
      await prisma.sectionTeacher.deleteMany({
        where: { sectionId: request.params.id, teacherId: request.params.teacherId },
      });
      return reply.code(204).send(null);
    },
  );

  app.get(
    "/classes/:id/students",
    {
      schema: {
        tags: ["classes"],
        summary: "The roster",
        security: [{ bearerAuth: [] }],
        params: idParam,
        querystring: z.object({ includeDropped: z.coerce.boolean().default(false) }),
        response: {
          200: z.object({
            students: z.array(
              z.object({
                student: z.object({
                  id: z.string(),
                  studentNumber: z.string().nullable(),
                  firstName: z.string(),
                  lastName: z.string(),
                  preferredName: z.string().nullable(),
                  displayName: z.string(),
                  gradeLevel: z.string().nullable(),
                  isActive: z.boolean(),
                }),
                enrolledOn: z.string(),
                droppedOn: z.string().nullable(),
              }),
            ),
          }),
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request) => {
      // The roster is the names of everybody else's children, so it stays on the
      // staff side. A family's own children come back from /family/students.
      requireStaff(request.caller);
      await requireSection(request.caller, request.params.id);

      const enrollments = await prisma.enrollment.findMany({
        where: {
          sectionId: request.params.id,
          droppedOn: request.query.includeDropped ? undefined : null,
        },
        include: { student: true },
        orderBy: [{ student: { lastName: "asc" } }, { student: { firstName: "asc" } }],
      });

      return {
        students: enrollments.map((e) => ({
          student: serializeStudent(e.student),
          enrolledOn: e.enrolledOn.toISOString(),
          droppedOn: e.droppedOn?.toISOString() ?? null,
        })),
      };
    },
  );

  app.post(
    "/classes/:id/students",
    {
      schema: {
        tags: ["classes"],
        summary: "Enrol students",
        description: "Re-enrolling a dropped student clears the drop date and keeps their marks.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({ studentIds: z.array(z.string().uuid()).min(1) }),
        response: { 200: z.object({ enrolled: z.number() }), 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      await requireSection(request.caller, request.params.id, { write: true });
      const sectionId = request.params.id;

      const students = await prisma.student.findMany({
        where: { id: { in: request.body.studentIds }, schoolId: request.caller.schoolId },
        select: { id: true },
      });

      await prisma.$transaction(
        students.map((s) =>
          prisma.enrollment.upsert({
            where: { sectionId_studentId: { sectionId, studentId: s.id } },
            create: { sectionId, studentId: s.id },
            update: { droppedOn: null },
          }),
        ),
      );

      return { enrolled: students.length };
    },
  );

  app.delete(
    "/classes/:id/students/:studentId",
    {
      schema: {
        tags: ["classes"],
        summary: "Drop a student from a class",
        description:
          "Marks the enrolment dropped rather than deleting it: the marks already recorded still have to add up.",
        security: [{ bearerAuth: [] }],
        params: idParam.extend({ studentId: z.string().uuid() }),
        response: { 204: z.null(), 403: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      await requireSection(request.caller, request.params.id, { write: true });
      await prisma.enrollment.updateMany({
        where: { sectionId: request.params.id, studentId: request.params.studentId },
        data: { droppedOn: new Date() },
      });
      return reply.code(204).send(null);
    },
  );
};
