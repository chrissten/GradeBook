import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { errorSchema, idParam } from "../lib/http.js";
import { serializeStudent } from "../lib/serialize.js";
import {
  requireAdmin,
  sectionIdsForTeacher,
  studentIdsForFamily,
  type Caller,
} from "../lib/access.js";
import { badRequest, notFound } from "../lib/errors.js";

const studentSchema = z.object({
  id: z.string(),
  studentNumber: z.string().nullable(),
  firstName: z.string(),
  lastName: z.string(),
  preferredName: z.string().nullable(),
  displayName: z.string(),
  gradeLevel: z.string().nullable(),
  isActive: z.boolean(),
});

const guardianSchema = z.object({
  guardianId: z.string(),
  name: z.string(),
  email: z.string(),
  relationship: z.string().nullable(),
  canViewGrades: z.boolean(),
  isPrimary: z.boolean(),
});

export const studentRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  /// Which students this caller may even see listed. A teacher sees the children
  /// in their own classes; a family sees their own.
  async function visibleStudentFilter(caller: Caller): Promise<Prisma.StudentWhereInput> {
    if (caller.role === "ADMIN") return {};
    if (caller.role === "TEACHER") {
      const sectionIds = await sectionIdsForTeacher(caller.id);
      return { enrollments: { some: { sectionId: { in: sectionIds }, droppedOn: null } } };
    }
    return { id: { in: await studentIdsForFamily(caller) } };
  }

  app.get(
    "/students",
    {
      schema: {
        tags: ["students"],
        summary: "List students the caller may see",
        security: [{ bearerAuth: [] }],
        querystring: z.object({
          q: z.string().optional(),
          gradeLevel: z.string().optional(),
          includeInactive: z.coerce.boolean().default(false),
        }),
        response: { 200: z.object({ students: z.array(studentSchema) }) },
      },
    },
    async (request) => {
      const { q, gradeLevel, includeInactive } = request.query;
      const students = await prisma.student.findMany({
        where: {
          schoolId: request.caller.schoolId,
          isActive: includeInactive ? undefined : true,
          gradeLevel,
          ...(await visibleStudentFilter(request.caller)),
          ...(q
            ? {
                OR: [
                  { firstName: { contains: q, mode: "insensitive" as const } },
                  { lastName: { contains: q, mode: "insensitive" as const } },
                  { studentNumber: { contains: q, mode: "insensitive" as const } },
                ],
              }
            : {}),
        },
        orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      });
      return { students: students.map(serializeStudent) };
    },
  );

  app.post(
    "/students",
    {
      schema: {
        tags: ["students"],
        summary: "Add a student",
        security: [{ bearerAuth: [] }],
        body: z.object({
          firstName: z.string().min(1),
          lastName: z.string().min(1),
          preferredName: z.string().optional(),
          studentNumber: z.string().optional(),
          gradeLevel: z.string().optional(),
          birthDate: z.coerce.date().optional(),
        }),
        response: { 201: studentSchema, 403: errorSchema },
      },
    },
    async (request, reply) => {
      requireAdmin(request.caller);
      const student = await prisma.student.create({
        data: { schoolId: request.caller.schoolId, ...request.body },
      });
      return reply.code(201).send(serializeStudent(student));
    },
  );

  app.patch(
    "/students/:id",
    {
      schema: {
        tags: ["students"],
        summary: "Update a student",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({
          firstName: z.string().min(1).optional(),
          lastName: z.string().min(1).optional(),
          preferredName: z.string().nullable().optional(),
          studentNumber: z.string().nullable().optional(),
          gradeLevel: z.string().nullable().optional(),
          isActive: z.boolean().optional(),
        }),
        response: { 200: studentSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      const student = await prisma.student.findFirst({
        where: { id: request.params.id, schoolId: request.caller.schoolId },
      });
      if (!student) throw notFound("Student");
      return serializeStudent(
        await prisma.student.update({ where: { id: student.id }, data: request.body }),
      );
    },
  );

  app.get(
    "/students/:id/guardians",
    {
      schema: {
        tags: ["students"],
        summary: "Who may see this student's grades",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: { 200: z.object({ guardians: z.array(guardianSchema) }), 403: errorSchema },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      const links = await prisma.guardianship.findMany({
        where: { studentId: request.params.id, student: { schoolId: request.caller.schoolId } },
        include: { guardian: true },
      });
      return {
        guardians: links.map((l) => ({
          guardianId: l.guardianId,
          name: `${l.guardian.firstName} ${l.guardian.lastName}`,
          email: l.guardian.email,
          relationship: l.relationship,
          canViewGrades: l.canViewGrades,
          isPrimary: l.isPrimary,
        })),
      };
    },
  );

  app.put(
    "/students/:id/guardians/:guardianId",
    {
      schema: {
        tags: ["students"],
        summary: "Link an adult's account to a student, or update the link",
        description:
          "Any account but a student login can be a guardian — a teacher whose own children are at the school is a parent here like anybody else.",
        security: [{ bearerAuth: [] }],
        params: idParam.extend({ guardianId: z.string().uuid() }),
        body: z.object({
          relationship: z.string().optional(),
          canViewGrades: z.boolean().default(true),
          isPrimary: z.boolean().default(false),
        }),
        response: { 200: guardianSchema, 400: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      const { id: studentId, guardianId } = request.params;

      const [student, guardian] = await Promise.all([
        prisma.student.findFirst({ where: { id: studentId, schoolId: request.caller.schoolId } }),
        prisma.user.findFirst({ where: { id: guardianId, schoolId: request.caller.schoolId } }),
      ]);
      if (!student) throw notFound("Student");
      if (!guardian) throw notFound("Account");
      // A student login is a window onto one child's own record; it cannot also
      // be somebody's guardian. Every other kind of account can.
      if (guardian.role === "STUDENT") {
        throw badRequest("A student login cannot be a guardian");
      }

      const link = await prisma.guardianship.upsert({
        where: { guardianId_studentId: { guardianId, studentId } },
        create: { guardianId, studentId, ...request.body },
        update: request.body,
      });

      return {
        guardianId,
        name: `${guardian.firstName} ${guardian.lastName}`,
        email: guardian.email,
        relationship: link.relationship,
        canViewGrades: link.canViewGrades,
        isPrimary: link.isPrimary,
      };
    },
  );

  app.delete(
    "/students/:id/guardians/:guardianId",
    {
      schema: {
        tags: ["students"],
        summary: "Unlink a parent from a student",
        security: [{ bearerAuth: [] }],
        params: idParam.extend({ guardianId: z.string().uuid() }),
        response: { 204: z.null(), 403: errorSchema },
      },
    },
    async (request, reply) => {
      requireAdmin(request.caller);
      await prisma.guardianship.deleteMany({
        where: {
          studentId: request.params.id,
          guardianId: request.params.guardianId,
          student: { schoolId: request.caller.schoolId },
        },
      });
      return reply.code(204).send(null);
    },
  );
};
