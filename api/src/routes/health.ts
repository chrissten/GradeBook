import { z } from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { prisma } from "../lib/prisma.js";

export const healthRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/health",
    {
      schema: {
        tags: ["system"],
        summary: "Liveness and database check",
        response: {
          200: z.object({ status: z.literal("ok"), database: z.boolean(), version: z.string() }),
        },
      },
    },
    async () => {
      let database = true;
      try {
        await prisma.$queryRaw`SELECT 1`;
      } catch {
        database = false;
      }
      return { status: "ok" as const, database, version: VERSION };
    },
  );
};

/// The commit this server is running, as Railway names it ("dev" off Railway). The web
/// footer shows the same, from its own build, so the two can be compared.
const VERSION = process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7) ?? "dev";
