import { randomBytes, createHash } from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { User } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { errorSchema } from "../lib/http.js";
import { serializeUser } from "../lib/serialize.js";
import { seedSchoolDefaults } from "../lib/defaults.js";
import { env } from "../env.js";
import {
  USERNAME_RULE,
  isValidUsername,
  normalizeUsername,
  suggestUsername,
} from "../lib/username.js";

const hashRefreshToken = (token: string) => createHash("sha256").update(token).digest("hex");

const credentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

/// What a sign-in carries: the login ID, in `username`. `email` is still accepted
/// in the same place — older clients send it, and an account can still be reached
/// by its email as long as that email belongs to nobody else.
const loginSchema = z
  .object({
    username: z.string().min(1).optional(),
    email: z.string().min(1).optional(),
    password: z.string().min(1),
    deviceLabel: z.string().optional(),
  })
  .refine((body) => body.username || body.email, { message: "Enter your login ID" });

const userSchema = z.object({
  id: z.string(),
  username: z.string(),
  email: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  honorific: z.string().nullable(),
  name: z.string(),
  role: z.enum(["ADMIN", "TEACHER", "PARENT", "STUDENT"]),
  schoolId: z.string(),
  studentId: z.string().nullable(),
  isActive: z.boolean(),
  mustChangePassword: z.boolean(),
  createdAt: z.string(),
  /// How many children this account is a guardian of, with grade access. Staff
  /// are told so the app can offer them the family view as well as their own.
  childCount: z.number(),
});

const sessionSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  user: userSchema,
});

export const authRoutes: FastifyPluginAsyncZod = async (app) => {
  /// Issues a fresh access/refresh pair and records the refresh token hash.
  /// How many children an account is a guardian of, with grade access. A
  /// teacher whose own children are at the school gets the family view too, so
  /// the app has to be told.
  async function childCountFor(userId: string) {
    return prisma.guardianship.count({ where: { guardianId: userId, canViewGrades: true } });
  }

  async function issueSession(user: User, deviceLabel?: string) {
    const accessToken = app.jwt.sign({
      sub: user.id,
      email: user.email,
      role: user.role,
      schoolId: user.schoolId,
      studentId: user.studentId,
      mustChangePassword: user.mustChangePassword,
    });

    const refreshToken = randomBytes(48).toString("base64url");
    const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);

    await prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: hashRefreshToken(refreshToken),
        deviceLabel,
        expiresAt,
      },
    });

    return {
      accessToken,
      refreshToken,
      user: { ...serializeUser(user), childCount: await childCountFor(user.id) },
    };
  }

  app.post(
    "/register",
    {
      schema: {
        tags: ["auth"],
        summary: "Claim a brand-new instance: creates the school and its first admin",
        description:
          "Only works while no accounts exist. After that, access is by invitation: an admin creates accounts through POST /users.",
        body: credentialsSchema.extend({
          /// Defaults to the part of the email before the @.
          username: z.string().optional(),
          schoolName: z.string().min(1),
          firstName: z.string().min(1),
          lastName: z.string().min(1),
          timezone: z.string().default("America/Chicago"),
          deviceLabel: z.string().optional(),
        }),
        response: { 201: sessionSchema, 400: errorSchema, 403: errorSchema },
      },
    },
    async (request, reply) => {
      // Bootstrap only. Once anyone holds an account, who else gets one is the
      // administrator's decision, not a stranger's.
      if ((await prisma.user.count()) > 0) {
        return reply.code(403).send({
          error: "Forbidden",
          message: "Registration is closed. Ask an administrator for an account.",
        });
      }

      const { email, password, schoolName, firstName, lastName, timezone, deviceLabel } =
        request.body;
      const username = normalizeUsername(request.body.username ?? suggestUsername(email));
      if (!isValidUsername(username)) {
        return reply.code(400).send({ error: "Bad Request", message: USERNAME_RULE });
      }

      const user = await prisma.$transaction(async (tx) => {
        const school = await tx.school.create({ data: { name: schoolName, timezone } });
        // A school with no grade codes and no grading scale cannot record a mark,
        // so the defaults land with it rather than waiting on a setup screen.
        await seedSchoolDefaults(tx, school.id);
        return tx.user.create({
          data: {
            schoolId: school.id,
            username,
            email: email.toLowerCase(),
            firstName,
            lastName,
            passwordHash: await bcrypt.hash(password, 12),
            role: "ADMIN",
            preferences: { create: {} },
          },
        });
      });

      return reply.code(201).send(await issueSession(user, deviceLabel));
    },
  );

  app.post(
    "/login",
    {
      schema: {
        tags: ["auth"],
        summary: "Sign in",
        body: loginSchema,
        response: { 200: sessionSchema, 401: errorSchema },
      },
    },
    async (request, reply) => {
      const { password, deviceLabel } = request.body;
      const typed = normalizeUsername((request.body.username ?? request.body.email) as string);

      let user = await prisma.user.findUnique({ where: { username: typed } });

      // Anyone who still signs in with their email gets in the same way, provided
      // the address is theirs alone: with two accounts on one address there is no
      // telling which is meant, so that has to be a login ID.
      if (!user && typed.includes("@")) {
        const sharing = await prisma.user.findMany({
          where: { email: { equals: typed, mode: "insensitive" } },
          take: 2,
        });
        if (sharing.length === 1) user = sharing[0] ?? null;
      }

      // One message for both a wrong ID and a wrong password, so the reply
      // cannot be used to find out who holds an account here.
      const invalid = { error: "Unauthorized", message: "Incorrect login ID or password" };
      if (!user || !user.isActive) return reply.code(401).send(invalid);
      if (!(await bcrypt.compare(password, user.passwordHash))) return reply.code(401).send(invalid);

      return issueSession(user, deviceLabel);
    },
  );

  app.post(
    "/refresh",
    {
      schema: {
        tags: ["auth"],
        summary: "Exchange a refresh token for a new pair",
        description: "The presented token is revoked as it is used, so a stolen one works once.",
        body: z.object({ refreshToken: z.string(), deviceLabel: z.string().optional() }),
        response: { 200: sessionSchema, 401: errorSchema },
      },
    },
    async (request, reply) => {
      const record = await prisma.refreshToken.findUnique({
        where: { tokenHash: hashRefreshToken(request.body.refreshToken) },
        include: { user: true },
      });

      if (!record || record.revokedAt || record.expiresAt < new Date() || !record.user.isActive) {
        return reply.code(401).send({ error: "Unauthorized", message: "Invalid refresh token" });
      }

      await prisma.refreshToken.update({
        where: { id: record.id },
        data: { revokedAt: new Date() },
      });

      return issueSession(record.user, request.body.deviceLabel ?? record.deviceLabel ?? undefined);
    },
  );

  app.post(
    "/logout",
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ["auth"],
        summary: "Revoke a refresh token, or every session on this account",
        security: [{ bearerAuth: [] }],
        body: z.object({ refreshToken: z.string().optional(), allDevices: z.boolean().default(false) }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      if (request.body.allDevices) {
        await prisma.refreshToken.updateMany({
          where: { userId: request.caller.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await prisma.oAuthSession.updateMany({
          where: { userId: request.caller.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      } else if (request.body.refreshToken) {
        await prisma.refreshToken.updateMany({
          where: {
            userId: request.caller.id,
            tokenHash: hashRefreshToken(request.body.refreshToken),
          },
          data: { revokedAt: new Date() },
        });
      }
      return reply.code(204).send(null);
    },
  );

  app.get(
    "/me",
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ["auth"],
        summary: "The signed-in account",
        security: [{ bearerAuth: [] }],
        response: {
          200: userSchema.extend({ schoolName: z.string() }),
          404: errorSchema,
        },
      },
    },
    async (request, reply) => {
      const user = await prisma.user.findUnique({
        where: { id: request.caller.id },
        include: { school: true },
      });
      if (!user) return reply.code(404).send({ error: "Not Found", message: "Account not found" });
      return {
        ...serializeUser(user),
        schoolName: user.school.name,
        childCount: await childCountFor(user.id),
      };
    },
  );

  app.post(
    "/change-password",
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ["auth"],
        summary: "Replace your own password",
        description:
          "Every other session is signed out, so a password handed over by an admin cannot outlive the change.",
        security: [{ bearerAuth: [] }],
        body: z.object({
          currentPassword: z.string().min(1),
          newPassword: z.string().min(8).max(200),
        }),
        response: { 200: sessionSchema, 401: errorSchema, 404: errorSchema },
      },
    },
    async (request, reply) => {
      const user = await prisma.user.findUnique({ where: { id: request.caller.id } });
      if (!user) return reply.code(404).send({ error: "Not Found", message: "Account not found" });

      if (!(await bcrypt.compare(request.body.currentPassword, user.passwordHash))) {
        return reply
          .code(401)
          .send({ error: "Unauthorized", message: "Current password is incorrect" });
      }

      const updated = await prisma.user.update({
        where: { id: user.id },
        data: {
          passwordHash: await bcrypt.hash(request.body.newPassword, 12),
          mustChangePassword: false,
        },
      });

      await prisma.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      // A new password signs the person out of the school's other apps too.
      await prisma.oAuthSession.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      return issueSession(updated);
    },
  );
};
