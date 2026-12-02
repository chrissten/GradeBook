import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { errorSchema, idParam } from "../lib/http.js";
import { HONORIFIC_MAX } from "../lib/teacherName.js";
import { serializeStudent, serializeUser } from "../lib/serialize.js";
import { requireAdmin, requireStaff } from "../lib/access.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import {
  USERNAME_RULE,
  firstFreeUsername,
  isValidUsername,
  normalizeUsername,
  suggestUsername,
} from "../lib/username.js";

const roleSchema = z.enum(["ADMIN", "TEACHER", "PARENT", "STUDENT"]);

const userSchema = z.object({
  id: z.string(),
  username: z.string(),
  email: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  honorific: z.string().nullable(),
  name: z.string(),
  role: roleSchema,
  schoolId: z.string(),
  studentId: z.string().nullable(),
  isActive: z.boolean(),
  mustChangePassword: z.boolean(),
  createdAt: z.string(),
});

/// Readable, unambiguous, and thrown away once used: no 0/O or 1/l to misread
/// over the phone.
function temporaryPassword() {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  const bytes = randomBytes(12);
  return [...bytes].map((b) => alphabet[b % alphabet.length]).join("");
}

export const userRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  app.get(
    "/users",
    {
      schema: {
        tags: ["users"],
        summary: "List accounts in the school",
        security: [{ bearerAuth: [] }],
        querystring: z.object({
          role: roleSchema.optional(),
          /// "true" lists everyone who can be put on a class: teachers and administrators.
          canTeach: z.enum(["true"]).optional(),
          q: z.string().optional(),
          includeInactive: z.coerce.boolean().default(false),
        }),
        response: { 200: z.object({ users: z.array(userSchema) }), 403: errorSchema },
      },
    },
    async (request) => {
      const { caller } = request;
      // The staff directory is no part of a family's view: a parent or student
      // account is refused before any filtering is attempted. Teachers need the
      // teacher list to hand a class to a colleague; the rest of the directory is
      // an administrator's business.
      requireStaff(caller);
      if (caller.role !== "ADMIN" && request.query.role !== "TEACHER" && !request.query.canTeach) {
        requireAdmin(caller);
      }

      const { q } = request.query;
      const users = await prisma.user.findMany({
        where: {
          schoolId: caller.schoolId,
          role: request.query.canTeach ? { in: ["TEACHER", "ADMIN"] } : request.query.role,
          isActive: request.query.includeInactive ? undefined : true,
          ...(q
            ? {
                OR: [
                  { firstName: { contains: q, mode: "insensitive" as const } },
                  { lastName: { contains: q, mode: "insensitive" as const } },
                  { email: { contains: q, mode: "insensitive" as const } },
                  { username: { contains: q, mode: "insensitive" as const } },
                ],
              }
            : {}),
        },
        orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      });

      return { users: users.map(serializeUser) };
    },
  );

  app.post(
    "/users",
    {
      schema: {
        tags: ["users"],
        summary: "Create an account",
        description:
          "Returns a one-time password. It is shown once here and never again; the account must replace it at first sign-in.",
        security: [{ bearerAuth: [] }],
        body: z.object({
          /// The login ID. Left out, it is made from the email and made unique.
          username: z.string().optional(),
          email: z.string().email(),
          firstName: z.string().min(1),
          lastName: z.string().min(1),
          role: roleSchema,
          /// For a STUDENT login, the student record it signs in as.
          studentId: z.string().uuid().optional(),
        }),
        response: {
          201: z.object({ user: userSchema, temporaryPassword: z.string() }),
          400: errorSchema,
          403: errorSchema,
          409: errorSchema,
        },
      },
    },
    async (request, reply) => {
      requireAdmin(request.caller);
      const { email, firstName, lastName, role, studentId } = request.body;

      const isTaken = async (candidate: string) =>
        (await prisma.user.findUnique({ where: { username: candidate } })) !== null;
      let username: string;
      if (request.body.username) {
        username = normalizeUsername(request.body.username);
        if (!isValidUsername(username)) throw badRequest(USERNAME_RULE);
        if (await isTaken(username)) throw conflict(`The login ID "${username}" is already taken`);
      } else {
        username = await firstFreeUsername(suggestUsername(email), isTaken);
      }

      // A student login is a window onto exactly one student record, so it cannot
      // exist without one — and a student cannot be given two.
      if (role === "STUDENT") {
        if (!studentId) throw badRequest("A student login needs a student record");
        const student = await prisma.student.findFirst({
          where: { id: studentId, schoolId: request.caller.schoolId },
          include: { login: { select: { username: true } } },
        });
        if (!student) throw notFound("Student");
        if (student.login) {
          throw conflict(`${student.firstName} already signs in as ${student.login.username}`);
        }
      } else if (studentId) {
        throw badRequest("Only a student login is attached to a student record");
      }

      const password = temporaryPassword();
      const user = await prisma.user.create({
        data: {
          schoolId: request.caller.schoolId,
          username,
          email: email.toLowerCase(),
          firstName,
          lastName,
          role,
          studentId: role === "STUDENT" ? studentId : null,
          passwordHash: await bcrypt.hash(password, 12),
          mustChangePassword: true,
          preferences: { create: {} },
        },
      });

      return reply.code(201).send({ user: serializeUser(user), temporaryPassword: password });
    },
  );

  app.patch(
    "/users/:id",
    {
      schema: {
        tags: ["users"],
        summary: "Update an account",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({
          firstName: z.string().min(1).optional(),
          lastName: z.string().min(1).optional(),
          /// "Mr", "Mrs", "Dr"…: how the person is named on classes. Empty or null clears it.
          honorific: z.string().trim().max(HONORIFIC_MAX).nullable().optional(),
          role: roleSchema.optional(),
          isActive: z.boolean().optional(),
          /// Changing either is safe: the account is its id, not its email, and
          /// every other record points at the id.
          username: z.string().optional(),
          email: z.string().email().optional(),
        }),
        response: {
          200: userSchema,
          400: errorSchema,
          403: errorSchema,
          404: errorSchema,
          409: errorSchema,
        },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      const user = await prisma.user.findFirst({
        where: { id: request.params.id, schoolId: request.caller.schoolId },
      });
      if (!user) throw notFound("Account");

      const { role, isActive } = request.body;

      const data: Prisma.UserUpdateInput = {
        ...request.body,
        username: undefined,
        email: undefined,
        honorific: request.body.honorific === undefined ? undefined : request.body.honorific || null,
      };
      if (request.body.email !== undefined) data.email = request.body.email.toLowerCase();
      if (request.body.username !== undefined) {
        const username = normalizeUsername(request.body.username);
        if (!isValidUsername(username)) throw badRequest(USERNAME_RULE);
        const clash = await prisma.user.findUnique({ where: { username } });
        if (clash && clash.id !== user.id) {
          throw conflict(`The login ID "${username}" is already taken`);
        }
        data.username = username;
      }

      // An administrator cannot lock themselves out or quietly demote themselves
      // — the way back into the school's own settings has to stay open.
      if (user.id === request.caller.id) {
        if (isActive === false) throw badRequest("You cannot deactivate your own account");
        if (role && role !== "ADMIN") {
          throw badRequest("You cannot take administrator access away from yourself");
        }
      }

      // A student login is bound to its student record at creation, and that
      // record is the whole point of the account: the role is not a thing to swap.
      if (role && role !== user.role && (role === "STUDENT" || user.role === "STUDENT")) {
        throw badRequest(
          "A student login is tied to its student record. Deactivate it and create the right kind of account instead.",
        );
      }

      // Locking an account out takes its sessions with it, or the change does not
      // take effect until a token happens to expire.
      if (isActive === false) {
        await prisma.refreshToken.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        // ...and their sign-ins to the school's other apps.
        await prisma.oAuthSession.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      return serializeUser(
        await prisma.user.update({ where: { id: user.id }, data }),
      );
    },
  );

  app.get(
    "/users/:id/students",
    {
      schema: {
        tags: ["users"],
        summary: "The students a family account can see",
        description:
          "For a parent, the children they are a guardian of; for a student login, the one record it signs in as. This is the whole of what that account can reach.",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: {
          200: z.object({
            students: z.array(
              z.object({
                id: z.string(),
                displayName: z.string(),
                gradeLevel: z.string().nullable(),
                relationship: z.string().nullable(),
                canViewGrades: z.boolean(),
                isPrimary: z.boolean(),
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
      const user = await prisma.user.findFirst({
        where: { id: request.params.id, schoolId: request.caller.schoolId },
        include: { student: true },
      });
      if (!user) throw notFound("Account");

      if (user.role === "STUDENT") {
        const student = user.student;
        return {
          students: student
            ? [
                {
                  id: student.id,
                  displayName: serializeStudent(student).displayName,
                  gradeLevel: student.gradeLevel,
                  relationship: "Themselves",
                  canViewGrades: true,
                  isPrimary: true,
                },
              ]
            : [],
        };
      }

      const links = await prisma.guardianship.findMany({
        where: { guardianId: user.id, student: { schoolId: request.caller.schoolId } },
        include: { student: true },
        orderBy: [{ student: { lastName: "asc" } }, { student: { firstName: "asc" } }],
      });

      return {
        students: links.map((link) => ({
          id: link.studentId,
          displayName: serializeStudent(link.student).displayName,
          gradeLevel: link.student.gradeLevel,
          relationship: link.relationship,
          canViewGrades: link.canViewGrades,
          isPrimary: link.isPrimary,
        })),
      };
    },
  );

  app.post(
    "/users/:id/reset-password",
    {
      schema: {
        tags: ["users"],
        summary: "Issue a new one-time password",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: {
          200: z.object({ temporaryPassword: z.string() }),
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (request) => {
      requireAdmin(request.caller);
      const user = await prisma.user.findFirst({
        where: { id: request.params.id, schoolId: request.caller.schoolId },
      });
      if (!user) throw notFound("Account");

      const password = temporaryPassword();
      await prisma.$transaction([
        prisma.user.update({
          where: { id: user.id },
          data: { passwordHash: await bcrypt.hash(password, 12), mustChangePassword: true },
        }),
        prisma.refreshToken.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: new Date() },
        }),
        // Whoever held the old password is signed out of the school's other apps too.
        prisma.oAuthSession.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: new Date() },
        }),
      ]);

      return { temporaryPassword: password };
    },
  );
};
