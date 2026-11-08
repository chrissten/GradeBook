import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { OAuthClient } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { errorSchema, idParam } from "../lib/http.js";
import { conflict, notFound } from "../lib/errors.js";
import { hashToken, newToken, redirectUriProblem } from "../lib/oidc.js";

/* Registering the school's other apps. An app that is not in this list cannot ask
   anyone who they are. Administrators only. */

const roleSchema = z.enum(["ADMIN", "TEACHER", "PARENT", "STUDENT"]);

const clientSchema = z.object({
  id: z.string(),
  clientId: z.string(),
  name: z.string(),
  redirectUris: z.array(z.string()),
  allowedRoles: z.array(roleSchema),
  trusted: z.boolean(),
  isActive: z.boolean(),
  /// Whether the app has a secret (a server-side app) or relies on PKCE alone.
  confidential: z.boolean(),
  createdAt: z.string(),
});

const serialize = (client: OAuthClient) => ({
  id: client.id,
  clientId: client.clientId,
  name: client.name,
  redirectUris: client.redirectUris,
  allowedRoles: client.allowedRoles,
  trusted: client.trusted,
  isActive: client.isActive,
  confidential: client.secretHash !== null,
  createdAt: client.createdAt.toISOString(),
});

const redirectUris = z
  .array(z.string().min(1))
  .min(1, "Give at least one redirect address")
  .max(20)
  .transform((list) => [...new Set(list.map((u) => u.trim()).filter(Boolean))])
  .superRefine((list, ctx) => {
    for (const uri of list) {
      const problem = redirectUriProblem(uri);
      if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
    }
  });

/// Shown once, when made. Only its hash is kept.
const makeSecret = () => newToken("secret", 32);

export const oauthClientRoutes: FastifyPluginAsyncZod = async (app) => {
  const admin = { onRequest: [app.requireRole("ADMIN")] };
  const tags = ["single sign-on"];
  const security = [{ bearerAuth: [] }];

  app.get(
    "/oauth-clients",
    {
      ...admin,
      schema: {
        tags,
        summary: "Apps registered for single sign-on",
        security,
        response: { 200: z.object({ clients: z.array(clientSchema) }) },
      },
    },
    async (request) => {
      const clients = await prisma.oAuthClient.findMany({
        where: { schoolId: request.caller.schoolId },
        orderBy: { name: "asc" },
      });
      return { clients: clients.map(serialize) };
    },
  );

  app.post(
    "/oauth-clients",
    {
      ...admin,
      schema: {
        tags,
        summary: "Register an app",
        description:
          "With confidential=true the response carries the app's client secret. It is shown this once; only a hash is kept.",
        security,
        body: z.object({
          clientId: z
            .string()
            .regex(/^[a-z0-9][a-z0-9-]{1,39}$/, "Use lower-case letters, numbers and dashes, e.g. photo-album"),
          name: z.string().min(1).max(80),
          redirectUris,
          allowedRoles: z.array(roleSchema).default([]),
          trusted: z.boolean().default(false),
          confidential: z.boolean().default(false),
        }),
        response: {
          201: z.object({ client: clientSchema, clientSecret: z.string().optional() }),
          400: errorSchema,
          409: errorSchema,
        },
      },
    },
    async (request, reply) => {
      const { confidential, ...rest } = request.body;
      if (await prisma.oAuthClient.findUnique({ where: { clientId: rest.clientId } })) {
        throw conflict(`There is already an app called "${rest.clientId}"`);
      }
      const secret = confidential ? makeSecret() : null;
      const client = await prisma.oAuthClient.create({
        data: {
          ...rest,
          schoolId: request.caller.schoolId,
          secretHash: secret ? hashToken(secret) : null,
        },
      });
      return reply
        .code(201)
        .send({ client: serialize(client), clientSecret: secret ?? undefined });
    },
  );

  app.patch(
    "/oauth-clients/:id",
    {
      ...admin,
      schema: {
        tags,
        summary: "Change an app's name, addresses, audience, or switch it off",
        security,
        params: idParam,
        body: z.object({
          name: z.string().min(1).max(80).optional(),
          redirectUris: redirectUris.optional(),
          allowedRoles: z.array(roleSchema).optional(),
          trusted: z.boolean().optional(),
          isActive: z.boolean().optional(),
        }),
        response: { 200: clientSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const existing = await prisma.oAuthClient.findFirst({
        where: { id: request.params.id, schoolId: request.caller.schoolId },
      });
      if (!existing) throw notFound("App");

      // Switching an app off ends everyone's sessions in it, rather than waiting
      // for their tokens to lapse.
      if (request.body.isActive === false) {
        await prisma.oAuthSession.updateMany({
          where: { clientId: existing.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      return serialize(
        await prisma.oAuthClient.update({ where: { id: existing.id }, data: request.body }),
      );
    },
  );

  app.post(
    "/oauth-clients/:id/secret",
    {
      ...admin,
      schema: {
        tags,
        summary: "Make a new client secret (the old one stops working)",
        description: "For an app with a server of its own. Shown once.",
        security,
        params: idParam,
        response: { 200: z.object({ clientSecret: z.string() }), 404: errorSchema },
      },
    },
    async (request) => {
      const existing = await prisma.oAuthClient.findFirst({
        where: { id: request.params.id, schoolId: request.caller.schoolId },
      });
      if (!existing) throw notFound("App");
      const secret = makeSecret();
      await prisma.oAuthClient.update({
        where: { id: existing.id },
        data: { secretHash: hashToken(secret) },
      });
      return { clientSecret: secret };
    },
  );

  app.post(
    "/oauth-clients/:id/sign-out-everyone",
    {
      ...admin,
      schema: {
        tags,
        summary: "End every person's session in an app",
        security,
        params: idParam,
        response: { 200: z.object({ ended: z.number() }), 404: errorSchema },
      },
    },
    async (request) => {
      const existing = await prisma.oAuthClient.findFirst({
        where: { id: request.params.id, schoolId: request.caller.schoolId },
      });
      if (!existing) throw notFound("App");
      const result = await prisma.oAuthSession.updateMany({
        where: { clientId: existing.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return { ended: result.count };
    },
  );
};
