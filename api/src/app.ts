import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import staticFiles from "@fastify/static";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import {
  serializerCompiler,
  validatorCompiler,
  jsonSchemaTransform,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { env, corsOrigins } from "./env.js";
import { AppError } from "./lib/errors.js";
import { authPlugin } from "./plugins/auth.js";
import { admissionsPublicRoutes, admissionsStaffRoutes } from "./routes/admissions.js";
import { assignmentRoutes } from "./routes/assignments.js";
import { attendanceRoutes } from "./routes/attendance.js";
import { authRoutes } from "./routes/auth.js";
import { calendarRoutes } from "./routes/calendar.js";
import { codeRoutes } from "./routes/codes.js";
import { excuseRoutes } from "./routes/excuses.js";
import { familyRoutes } from "./routes/family.js";
import { dropboxHostHook, dropboxPage, dropboxRoutes } from "./routes/dropbox.js";
import { finalGradeRoutes } from "./routes/finalGrades.js";
import { gradebookRoutes } from "./routes/gradebooks.js";
import { healthRoutes } from "./routes/health.js";
import { homeworkRoutes } from "./routes/homework.js";
import { importRoutes } from "./routes/imports.js";
import { notificationRoutes } from "./routes/notifications.js";
import { resourceRoutes } from "./routes/resources.js";
import { participationRoutes } from "./routes/participation.js";
import { planRoutes } from "./routes/plans.js";
import { noteRoutes } from "./routes/notes.js";
import { oauthRoutes, oidcDiscovery } from "./routes/oauth.js";
import { oauthClientRoutes } from "./routes/oauthClients.js";
import { reportViewRoutes } from "./routes/reportViews.js";
import { reportRoutes } from "./routes/reports.js";
import { scoreRoutes } from "./routes/scores.js";
import { sectionRoutes } from "./routes/sections.js";
import { studentRoutes } from "./routes/students.js";
import { termRoutes } from "./routes/terms.js";
import { userRoutes } from "./routes/users.js";

const here = dirname(fileURLToPath(import.meta.url));

export async function buildApp() {
  const app = Fastify({
    // Behind Railway's proxy; without this every visitor shares the proxy's address,
    // which would make the dropbox's per-device upload limit meaningless.
    trustProxy: true,
    logger: {
      level: env.NODE_ENV === "production" ? "info" : "debug",
      transport: env.NODE_ENV === "production" ? undefined : { target: "pino-pretty" },
    },
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(cors, {
    // The single sign-on endpoints an app's own server (or browser code) calls are
    // open to any origin: they take no cookies, and each is protected by a secret,
    // a PKCE verifier or a token. Everything else is for the gradebook alone.
    delegator: (request, callback) => {
      const origin = request.headers.origin;
      const open =
        request.url.startsWith("/api/v1/oauth/") || request.url.startsWith("/.well-known/");
      callback(
        null,
        open
          ? { origin: true, credentials: false }
          : {
              // A mobile client sends no Origin header, so allow origin-less requests too.
              origin: !origin || corsOrigins.includes(origin),
              credentials: true,
            },
      );
    },
  });

  await app.register(multipart, {
    // A class spreadsheet is small; anything larger is a mistake worth refusing.
    limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  });

  await app.register(swagger, {
    openapi: {
      info: {
        title: "GradeBook API",
        description:
          "Every client — the web app and any future mobile app — talks to this API only.",
        version: "0.1.0",
      },
      components: {
        securitySchemes: {
          bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
        },
      },
    },
    transform: jsonSchemaTransform,
  });

  await app.register(swaggerUi, { routePrefix: "/docs" });
  await app.register(authPlugin);

  /// One error shape for everything: the deliberate failures raised by the access
  /// helpers, the ones Prisma raises, and the ones nobody predicted.
  app.setErrorHandler((caught: unknown, request, reply) => {
    const error = caught as Error & { statusCode?: number; validation?: unknown };

    if (error instanceof AppError) {
      return reply.code(error.statusCode).send({ error: error.error, message: error.message });
    }

    if (error instanceof ZodError || error.validation) {
      return reply.code(400).send({
        error: "Bad Request",
        message: error.message,
      });
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") {
        return reply
          .code(409)
          .send({ error: "Conflict", message: "That already exists" });
      }
      if (error.code === "P2025") {
        return reply.code(404).send({ error: "Not Found", message: "That record does not exist" });
      }
    }

    const status = (caught as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      return reply.code(status).send({ error: error.name ?? "Error", message: error.message });
    }

    // Never leak an internal message to a browser; the log keeps the detail.
    request.log.error({ err: error }, "unhandled error");
    return reply
      .code(500)
      .send({ error: "Internal Server Error", message: "Something went wrong" });
  });

  const v1 = async (instance: typeof app) => {
    await instance.register(healthRoutes);
    await instance.register(authRoutes, { prefix: "/auth" });
    await instance.register(userRoutes);
    await instance.register(studentRoutes);
    await instance.register(sectionRoutes);
    await instance.register(termRoutes);
    await instance.register(calendarRoutes);
    await instance.register(gradebookRoutes);
    await instance.register(assignmentRoutes);
    await instance.register(scoreRoutes);
    await instance.register(codeRoutes);
    await instance.register(attendanceRoutes);
    await instance.register(excuseRoutes);
    await instance.register(importRoutes);
    await instance.register(reportRoutes);
    await instance.register(reportViewRoutes);
    await instance.register(notificationRoutes);
    await instance.register(resourceRoutes);
    await instance.register(participationRoutes);
    await instance.register(planRoutes);
    await instance.register(noteRoutes);
    await instance.register(familyRoutes);
    await instance.register(finalGradeRoutes);
    // Public: no login, so it must never read or write anything but its own tables.
    await instance.register(dropboxRoutes);
    // The teacher's side of the dropbox: signed in, and only their own classes.
    await instance.register(homeworkRoutes);
    // Admissions: a family applies with no account (the secret in their link is the way in);
    // the office reads and decides signed in, administrators only.
    await instance.register(admissionsPublicRoutes);
    await instance.register(admissionsStaffRoutes);
    // Other apps sign people in with their gradebook account.
    await instance.register(oauthRoutes);
    await instance.register(oauthClientRoutes);
  };

  await app.register(v1 as never, { prefix: "/api/v1" });
  await app.register(dropboxPage);
  dropboxHostHook(app);
  await app.register(oidcDiscovery);

  // On Railway the API and the app are one service: if a built web app is sitting
  // next door, serve it, and let the client router handle anything that is not a
  // file or an API route.
  const webDist = resolve(here, "../../web/dist");
  if (existsSync(join(webDist, "index.html"))) {
    await app.register(staticFiles, { root: webDist, prefix: "/" });
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith("/api") || request.url.startsWith("/docs")) {
        return reply.code(404).send({ error: "Not Found", message: "No such endpoint" });
      }
      return reply.sendFile("index.html");
    });
  }

  return app;
}
