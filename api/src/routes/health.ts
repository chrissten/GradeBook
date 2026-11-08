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
          200: z.object({ status: z.literal("ok"), database: z.boolean() }),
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
      return { status: "ok" as const, database };
    },
  );
};
