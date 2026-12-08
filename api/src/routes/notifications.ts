import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { prisma } from "../lib/prisma.js";
import { errorSchema, idParam } from "../lib/http.js";
import { serializeNotification } from "../lib/serialize.js";
import { runPendingSweep } from "../lib/pending.js";
import { runFollowUpDigest, runWeeklyReports } from "../lib/alerts.js";
import { requireAdmin } from "../lib/access.js";
import { addAddress, resendCode, verifyAddress, MAX_ADDRESSES } from "../lib/addresses.js";
import { notFound } from "../lib/errors.js";

const notificationSchema = z.object({
  id: z.string(),
  type: z.enum([
    "PENDING_SCORES",
    "UNGRADED_ASSIGNMENT",
    "MISSING_WORK",
    "GRADE_POSTED",
    "EXCUSE_REQUESTED",
    "EXCUSE_DECIDED",
    "MARK_ALERT",
    "SPECIAL_MARKS_DIGEST",
    "WEEKLY_PROGRESS",
    "PLAN_CHANGED",
    "ADMISSION_SUBMITTED",
  ]),
  title: z.string(),
  body: z.string(),
  link: z.string().nullable(),
  readAt: z.string().nullable(),
  createdAt: z.string(),
});

const preferenceSchema = z.object({
  pendingDigest: z.enum(["OFF", "DAILY", "WEEKLY"]),
  emailEnabled: z.boolean(),
  digestHour: z.number(),
  pendingAfterDays: z.number(),
  markAlerts: z.boolean(),
  weeklyReport: z.boolean(),
  followUpDigest: z.boolean(),
  planAlerts: z.boolean(),
});

export const notificationRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("onRequest", app.authenticate);

  app.get(
    "/notifications",
    {
      schema: {
        tags: ["notifications"],
        summary: "What is waiting for the signed-in account",
        security: [{ bearerAuth: [] }],
        querystring: z.object({
          unreadOnly: z.coerce.boolean().default(false),
          limit: z.coerce.number().int().min(1).max(100).default(50),
        }),
        response: {
          200: z.object({ notifications: z.array(notificationSchema), unread: z.number() }),
        },
      },
    },
    async (request) => {
      const [notifications, unread] = await Promise.all([
        prisma.notification.findMany({
          where: {
            userId: request.caller.id,
            readAt: request.query.unreadOnly ? null : undefined,
          },
          orderBy: { createdAt: "desc" },
          take: request.query.limit,
        }),
        prisma.notification.count({ where: { userId: request.caller.id, readAt: null } }),
      ]);

      return { notifications: notifications.map(serializeNotification), unread };
    },
  );

  app.post(
    "/notifications/:id/read",
    {
      schema: {
        tags: ["notifications"],
        summary: "Mark one notification read",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      await prisma.notification.updateMany({
        where: { id: request.params.id, userId: request.caller.id, readAt: null },
        data: { readAt: new Date() },
      });
      return reply.code(204).send(null);
    },
  );

  app.post(
    "/notifications/read-all",
    {
      schema: {
        tags: ["notifications"],
        summary: "Mark everything read",
        security: [{ bearerAuth: [] }],
        response: { 200: z.object({ marked: z.number() }) },
      },
    },
    async (request) => {
      const { count } = await prisma.notification.updateMany({
        where: { userId: request.caller.id, readAt: null },
        data: { readAt: new Date() },
      });
      return { marked: count };
    },
  );

  app.get(
    "/notification-preferences",
    {
      schema: {
        tags: ["notifications"],
        summary: "How and when this account is told about pending work",
        security: [{ bearerAuth: [] }],
        response: { 200: preferenceSchema },
      },
    },
    async (request) => {
      const prefs = await prisma.notificationPreference.upsert({
        where: { userId: request.caller.id },
        create: { userId: request.caller.id },
        update: {},
      });
      return {
        pendingDigest: prefs.pendingDigest,
        emailEnabled: prefs.emailEnabled,
        digestHour: prefs.digestHour,
        pendingAfterDays: prefs.pendingAfterDays,
        markAlerts: prefs.markAlerts,
        weeklyReport: prefs.weeklyReport,
        followUpDigest: prefs.followUpDigest,
        planAlerts: prefs.planAlerts,
      };
    },
  );

  app.patch(
    "/notification-preferences",
    {
      schema: {
        tags: ["notifications"],
        summary: "Change the digest settings",
        security: [{ bearerAuth: [] }],
        body: z.object({
          pendingDigest: z.enum(["OFF", "DAILY", "WEEKLY"]).optional(),
          emailEnabled: z.boolean().optional(),
          digestHour: z.number().int().min(0).max(23).optional(),
          pendingAfterDays: z.number().int().min(0).max(60).optional(),
          markAlerts: z.boolean().optional(),
          weeklyReport: z.boolean().optional(),
          followUpDigest: z.boolean().optional(),
          planAlerts: z.boolean().optional(),
        }),
        response: { 200: preferenceSchema },
      },
    },
    async (request) => {
      const prefs = await prisma.notificationPreference.upsert({
        where: { userId: request.caller.id },
        create: { userId: request.caller.id, ...request.body },
        update: request.body,
      });
      return {
        pendingDigest: prefs.pendingDigest,
        emailEnabled: prefs.emailEnabled,
        digestHour: prefs.digestHour,
        pendingAfterDays: prefs.pendingAfterDays,
        markAlerts: prefs.markAlerts,
        weeklyReport: prefs.weeklyReport,
        followUpDigest: prefs.followUpDigest,
        planAlerts: prefs.planAlerts,
      };
    },
  );

  app.post(
    "/notifications/send-pending-digest",
    {
      schema: {
        tags: ["notifications"],
        summary: "Run the pending sweep for yourself now",
        description:
          "The same job the scheduler runs hourly, forced for this account — useful for checking the settings without waiting for the digest hour.",
        security: [{ bearerAuth: [] }],
        response: {
          200: z.object({
            teachersChecked: z.number(),
            notificationsCreated: z.number(),
            emailsSent: z.number(),
          }),
          403: errorSchema,
        },
      },
    },
    async (request) => {
      return runPendingSweep(request.log, { force: true, userId: request.caller.id });
    },
  );

  const digestResult = z.object({
    recipients: z.number(),
    notificationsCreated: z.number(),
    emailsSent: z.number(),
  });

  app.post(
    "/notifications/send-follow-up-digest",
    {
      schema: {
        tags: ["notifications"],
        summary: "Send yourself the outstanding-marks list now",
        description:
          "The Monday and Wednesday noon list of MWP, MWA, MUR, INC and REDO in your classes, forced for this account instead of waiting for the clock.",
        security: [{ bearerAuth: [] }],
        response: { 200: digestResult, 403: errorSchema },
      },
    },
    async (request) => runFollowUpDigest(request.log, { force: true, userId: request.caller.id }),
  );

  app.post(
    "/notifications/send-weekly-reports",
    {
      schema: {
        tags: ["notifications"],
        summary: "Send the weekly progress report now",
        description:
          "Administrators only. Name one parent with `guardianId` to send just theirs (a way to check what a family receives); without it, `all: true` is required, because it emails every parent whose child is in a class that sends the report.",
        security: [{ bearerAuth: [] }],
        body: z.object({ guardianId: z.string().uuid().optional(), all: z.boolean().optional() }),
        response: { 200: digestResult, 400: errorSchema, 403: errorSchema },
      },
    },
    async (request, reply) => {
      requireAdmin(request.caller);
      if (!request.body.guardianId && !request.body.all) {
        return reply.code(400).send({
          error: "Bad Request",
          message: "Name a parent with guardianId, or pass all: true to send to every parent",
        });
      }
      return runWeeklyReports(request.log, { force: true, guardianId: request.body.guardianId });
    },
  );
  // --- Where notification email goes ------------------------------------------

  const addressSchema = z.object({
    id: z.string(),
    email: z.string(),
    verified: z.boolean(),
  });
  const addressList = z.object({
    accountEmail: z.string(),
    max: z.number(),
    addresses: z.array(addressSchema),
  });

  async function loadUser(id: string) {
    const user = await prisma.user.findUnique({
      where: { id },
      select: { id: true, email: true, firstName: true, lastName: true },
    });
    if (!user) throw notFound("Account");
    return user;
  }

  async function listAddresses(userId: string, accountEmail: string) {
    const rows = await prisma.notificationAddress.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
    });
    return {
      accountEmail,
      max: MAX_ADDRESSES,
      addresses: rows.map((r) => ({ id: r.id, email: r.email, verified: r.verifiedAt !== null })),
    };
  }

  app.get(
    "/notification-addresses",
    {
      schema: {
        tags: ["notifications"],
        summary: "The addresses your notification email goes to",
        description:
          "The account address always receives; extras receive only once confirmed with the code sent to them.",
        security: [{ bearerAuth: [] }],
        response: { 200: addressList },
      },
    },
    async (request) => {
      const user = await loadUser(request.caller.id);
      return listAddresses(user.id, user.email);
    },
  );

  app.post(
    "/notification-addresses",
    {
      schema: {
        tags: ["notifications"],
        summary: "Add an address and email it a confirmation code",
        security: [{ bearerAuth: [] }],
        body: z.object({ email: z.string().trim().email().max(200) }),
        response: {
          201: addressList.extend({ codeEmailed: z.boolean() }),
          400: errorSchema,
          409: errorSchema,
        },
      },
    },
    async (request, reply) => {
      const user = await loadUser(request.caller.id);
      const { emailed } = await addAddress(request.log, user, request.body.email);
      return reply.code(201).send({ ...(await listAddresses(user.id, user.email)), codeEmailed: emailed });
    },
  );

  app.post(
    "/notification-addresses/:id/verify",
    {
      schema: {
        tags: ["notifications"],
        summary: "Confirm an address with the code that was emailed to it",
        security: [{ bearerAuth: [] }],
        params: idParam,
        body: z.object({ code: z.string().trim().regex(/^\d{6}$/, "The code is six digits") }),
        response: { 200: addressList, 400: errorSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const user = await loadUser(request.caller.id);
      await verifyAddress(user.id, request.params.id, request.body.code);
      return listAddresses(user.id, user.email);
    },
  );

  app.post(
    "/notification-addresses/:id/resend",
    {
      schema: {
        tags: ["notifications"],
        summary: "Send a fresh confirmation code",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: { 200: z.object({ codeEmailed: z.boolean() }), 400: errorSchema, 404: errorSchema, 409: errorSchema },
      },
    },
    async (request) => {
      const user = await loadUser(request.caller.id);
      return { codeEmailed: await resendCode(request.log, user, request.params.id) };
    },
  );

  app.delete(
    "/notification-addresses/:id",
    {
      schema: {
        tags: ["notifications"],
        summary: "Stop sending to an address",
        security: [{ bearerAuth: [] }],
        params: idParam,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      await prisma.notificationAddress.deleteMany({
        where: { id: request.params.id, userId: request.caller.id },
      });
      return reply.code(204).send(null);
    },
  );
};
