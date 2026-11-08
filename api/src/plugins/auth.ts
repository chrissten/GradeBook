import fp from "fastify-plugin";
import fastifyJwt from "@fastify/jwt";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Role } from "@prisma/client";
import { env } from "../env.js";
import type { Caller } from "../lib/access.js";

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: Role;
  schoolId: string;
  studentId: string | null;
  mustChangePassword: boolean;
}

/// The only things someone holding an admin-issued password may do before
/// replacing it.
const ALLOWED_WHILE_PASSWORD_STALE = [
  "/api/v1/auth/change-password",
  "/api/v1/auth/me",
  "/api/v1/auth/logout",
  "/api/v1/auth/refresh",
];

declare module "fastify" {
  interface FastifyInstance {
    /// Rejects the request unless it carries a valid access token.
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    /// Rejects the request unless the caller holds one of the given roles.
    requireRole: (
      ...roles: Role[]
    ) => (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
  interface FastifyRequest {
    /// Who is calling, in the shape the access helpers want.
    caller: Caller;
  }
}

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: AccessTokenPayload;
    user: AccessTokenPayload;
  }
}

export const authPlugin = fp(async (app) => {
  await app.register(fastifyJwt, {
    secret: env.JWT_SECRET,
    sign: { expiresIn: env.ACCESS_TOKEN_TTL },
  });

  app.decorateRequest("caller", null as unknown as Caller);

  /// Carried in the token so the check costs no database round trip; tokens are
  /// short-lived, and changing the password mints a fresh one.
  function blockedForStalePassword(request: FastifyRequest) {
    if (!request.user.mustChangePassword) return false;
    return !ALLOWED_WHILE_PASSWORD_STALE.includes(request.routeOptions.url ?? "");
  }

  const staleMessage = "Set your own password before using the app";

  async function verify(request: FastifyRequest, reply: FastifyReply) {
    try {
      await request.jwtVerify();
    } catch {
      reply.code(401).send({ error: "Unauthorized", message: "Missing or invalid token" });
      return false;
    }
    if (blockedForStalePassword(request)) {
      reply.code(403).send({ error: "Forbidden", message: staleMessage });
      return false;
    }
    request.caller = {
      id: request.user.sub,
      schoolId: request.user.schoolId,
      role: request.user.role,
      studentId: request.user.studentId,
    };
    return true;
  }

  app.decorate("authenticate", async (request: FastifyRequest, reply: FastifyReply) => {
    await verify(request, reply);
  });

  app.decorate("requireRole", (...roles: Role[]) => {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      if (!(await verify(request, reply))) return;
      if (!roles.includes(request.user.role)) {
        return reply.code(403).send({ error: "Forbidden", message: "Insufficient role" });
      }
    };
  });
});
